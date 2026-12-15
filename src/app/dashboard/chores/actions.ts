"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { requireIdentity } from "@/lib/auth";

const choreInput = z.object({
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(1000),
  category: z.string().trim().min(2).max(50),
  priority: z.enum(["low", "normal", "high"]),
  points: z.coerce.number().int().min(1).max(100),
  evidence: z.literal("on").optional(),
  date: z.iso.date(),
  time: z.iso.time({ precision: -1 }),
});

const templateInput = choreInput.extend({
  recurrence: z.enum(["daily", "weekly"]),
  weekday: z.coerce.number().int().min(1).max(7).default(1),
  days: z.array(z.coerce.number().int().min(1).max(7)).max(7),
  active: z.literal("on").optional(),
});

function fields(input: z.infer<typeof choreInput>, householdId: string) {
  return {
    target_household: householdId,
    task_name: input.name,
    task_description: input.description,
    task_category: input.category,
    task_priority: input.priority,
    points: input.points,
    photo_required: Boolean(input.evidence),
    local_due_time: input.time,
  };
}

function refreshed() {
  revalidatePath("/dashboard");
  revalidatePath("/dashboard/chores");
}

export async function createChore(householdId: string, _: ActionResult, form: FormData): Promise<ActionResult> {
  const input = choreInput.safeParse(Object.fromEntries(form));
  if (!input.success) return { error: "Check the chore name, category, points, and deadline." };
  const { client } = await requireIdentity();
  const { data: choreId, error } = await client.rpc("create_chore", {
    ...fields(input.data, householdId), scheduled_day: input.data.date,
  });
  if (error) return { error: "The chore could not be saved." };
  refreshed();
  const assignee = z.uuid().safeParse(form.get("assignee")).data;
  if (assignee && typeof choreId === "string") {
    const assigned = await client.rpc("assign_chore", { target_household: householdId, target_task: choreId, target_member: assignee });
    if (assigned.error) return { message: "Chore created, but it could not be given to that roommate. Assign it from the list." };
    revalidatePath("/dashboard/inbox");
    return { message: "Chore created and assigned." };
  }
  return { message: "Chore created." };
}

export async function saveTemplate(householdId: string, templateId: string | null, _: ActionResult, form: FormData): Promise<ActionResult> {
  const input = templateInput.safeParse({ ...Object.fromEntries(form), days: form.getAll("days") });
  if (!input.success) return { error: "Check the chore details and schedule." };
  if (input.data.recurrence === "daily" && input.data.days.length === 0) return { error: "Pick at least one day for this chore." };
  const { client } = await requireIdentity();
  const order = z.array(z.uuid()).max(6).safeParse(form.getAll("rotation"));
  if (!order.success) return { error: "Choose each roommate at most once." };
  const { data: savedId, error } = await client.rpc("save_task_template", {
    ...fields(input.data, householdId),
    target_template: templateId,
    frequency: input.data.recurrence,
    weekly_day: input.data.recurrence === "weekly" ? input.data.weekday : null,
    chosen_days: input.data.recurrence === "daily" ? [...new Set(input.data.days)].sort() : null,
    first_day: input.data.date,
    enabled: Boolean(input.data.active),
  });
  if (error || typeof savedId !== "string") return { error: "The recurring chore could not be saved." };
  const ordered = await client.rpc("set_template_rotation", { target_household: householdId, target_template: savedId, ordered_members: order.data });
  refreshed();
  if (ordered.error) return { error: "The chore was saved, but the roommate order could not be. Open it again and set the order." };
  return { message: order.data.length ? "Recurring chore saved with your order." : "Recurring chore saved." };
}

export async function cancelChore(householdId: string, choreId: string): Promise<ActionResult> {
  const { client } = await requireIdentity();
  const { error } = await client.rpc("cancel_chore", { target_household: householdId, target_task: choreId });
  if (error) return { error: "This chore could not be cancelled." };
  refreshed();
  return { message: "Chore cancelled." };
}

const deleteErrors = new Set([
  "This chore no longer exists", "This recurring chore no longer exists",
  "Cancel this chore, or delete its recurring chore, because it repeats on a schedule",
  "This chore has completed work on record and cannot be deleted",
  "This recurring chore has completed work on record, so pause it instead",
]);

/** Removes a chore that was created by mistake, for everyone. Only administrators can. */
export async function deleteChore(householdId: string, choreId: string): Promise<ActionResult> {
  const { client } = await requireIdentity();
  const { error } = await client.rpc("delete_chore", { target_household: householdId, target_task: choreId });
  if (error) return { error: deleteErrors.has(error.message) ? error.message : "This chore could not be deleted." };
  refreshed();
  revalidatePath("/dashboard/inbox");
  revalidatePath("/dashboard/groceries");
  revalidatePath("/dashboard/activity");
  return { message: "Chore deleted." };
}

/** Removes a recurring chore and the chores it already created, as long as none of them were completed. */
export async function deleteTemplate(householdId: string, templateId: string): Promise<ActionResult> {
  const { client } = await requireIdentity();
  const { error } = await client.rpc("delete_task_template", { target_household: householdId, target_template: templateId });
  if (error) return { error: deleteErrors.has(error.message) ? error.message : "This recurring chore could not be deleted." };
  refreshed();
  revalidatePath("/dashboard/inbox");
  revalidatePath("/dashboard/groceries");
  revalidatePath("/dashboard/activity");
  return { message: "Recurring chore deleted." };
}

const assignmentErrors = new Set([
  "This chore cannot be assigned",
  "This chore already has an assignee",
  "No roommate is available for this chore",
  "This roommate is unavailable for this chore",
  "This replacement offer is closed",
  "You are not eligible to take this chore",
  "The shopper owns this recorded trip",
]);

export async function assignChore(householdId: string, choreId: string, _: ActionResult, form: FormData): Promise<ActionResult> {
  const target = z.union([z.literal("automatic"), z.uuid()]).safeParse(form.get("assignee"));
  if (!target.success) return { error: "Choose a roommate or automatic assignment." };
  const { client } = await requireIdentity();
  const { error } = await client.rpc("assign_chore", {
    target_household: householdId,
    target_task: choreId,
    target_member: target.data === "automatic" ? null : target.data,
  });
  if (error) return { error: assignmentErrors.has(error.message) ? error.message : "The chore could not be assigned." };
  refreshed();
  revalidatePath("/dashboard/inbox");
  return { message: "Chore assigned." };
}

export async function claimReplacement(householdId: string, replacementId: string): Promise<ActionResult> {
  const { client } = await requireIdentity();
  const { error } = await client.rpc("claim_chore_replacement", {
    target_household: householdId,
    target_replacement: replacementId,
  });
  if (error) return { error: assignmentErrors.has(error.message) ? error.message : "The replacement could not be accepted." };
  refreshed();
  revalidatePath("/dashboard/inbox");
  return { message: "You took this chore." };
}
