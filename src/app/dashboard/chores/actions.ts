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
  weekday: z.coerce.number().int().min(1).max(7),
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
  const { error } = await client.rpc("create_chore", {
    ...fields(input.data, householdId), scheduled_day: input.data.date,
  });
  if (error) return { error: "The chore could not be saved." };
  refreshed();
  return { message: "Chore created." };
}

export async function saveTemplate(householdId: string, templateId: string | null, _: ActionResult, form: FormData): Promise<ActionResult> {
  const input = templateInput.safeParse(Object.fromEntries(form));
  if (!input.success) return { error: "Check the chore details and schedule." };
  const { client } = await requireIdentity();
  const { error } = await client.rpc("save_task_template", {
    ...fields(input.data, householdId),
    target_template: templateId,
    frequency: input.data.recurrence,
    weekly_day: input.data.recurrence === "weekly" ? input.data.weekday : null,
    first_day: input.data.date,
    enabled: Boolean(input.data.active),
  });
  if (error) return { error: "The recurring chore could not be saved." };
  refreshed();
  return { message: "Recurring chore saved." };
}

export async function cancelChore(householdId: string, choreId: string): Promise<ActionResult> {
  const { client } = await requireIdentity();
  const { error } = await client.rpc("cancel_chore", { target_household: householdId, target_task: choreId });
  if (error) return { error: "This chore could not be cancelled." };
  refreshed();
  return { message: "Chore cancelled." };
}
