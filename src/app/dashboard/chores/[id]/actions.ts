"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { uploadAttachment } from "@/lib/attachments";
import { requireIdentity } from "@/lib/auth";

const errors = new Set([
  "Only your unfinished chores can be swapped", "Choose an available roommate", "This chore already has an open swap",
  "You cannot respond to this swap", "This swap is no longer available", "You are unavailable for this chore",
  "This chore cannot move to that status", "Only the assigned roommate can submit this chore",
  "This chore needs a completion photo", "Choose a photo uploaded for this household", "This review is closed",
  "You cannot review your own submission", "Explain why the chore needs rework", "You have already reviewed this submission",
  "Record the shopping trip before submitting this chore",
  "The shopper owns this recorded trip",
]);

function result(error: { message: string } | null, task: string, message: string): ActionResult {
  if (error) return { error: errors.has(error.message) ? error.message : "Could not save the chore update." };
  revalidatePath(`/dashboard/chores/${task}`);
  revalidatePath("/dashboard/chores");
  revalidatePath("/dashboard/inbox");
  revalidatePath("/dashboard/contributions");
  revalidatePath("/dashboard/groceries");
  return { message };
}

export async function requestSwap(household: string, task: string, _: ActionResult, form: FormData) {
  const recipient = z.uuid().safeParse(form.get("recipient"));
  if (!recipient.success) return { error: "Choose a roommate." };
  const { client } = await requireIdentity();
  const { error } = await client.rpc("request_chore_swap", { target_household: household, target_task: task, proposed_assignee: recipient.data });
  return result(error, task, "Swap requested.");
}

export async function resolveSwap(household: string, task: string, swap: string, accept: boolean) {
  const { client } = await requireIdentity();
  const { error } = await client.rpc("resolve_chore_swap", { target_household: household, target_swap: swap, accept_swap: accept });
  return result(error, task, accept ? "Swap accepted." : "Swap closed.");
}

export async function advanceChore(household: string, task: string, status: "accepted" | "in_progress") {
  const { client } = await requireIdentity();
  const { error } = await client.rpc("advance_chore", { target_household: household, target_task: task, next_status: status });
  return result(error, task, status === "accepted" ? "Chore accepted." : "Chore started.");
}

export async function submitChore(household: string, task: string, _: ActionResult, form: FormData) {
  const notes = z.string().trim().max(1000).safeParse(form.get("notes"));
  if (!notes.success) return { error: "Use 1,000 characters or fewer for your notes." };
  const { client, userId } = await requireIdentity();
  const photo = await uploadAttachment(client, "chore-evidence", household, userId, form.get("photo"));
  if (photo.error) return { error: photo.error };
  const { error } = await client.rpc("submit_chore", {
    target_household: household, target_task: task, completion_notes: notes.data, photo_path: photo.path,
  });
  if (error && photo.path) await client.storage.from("chore-evidence").remove([photo.path]);
  return result(error, task, "Chore submitted for review.");
}

export async function vote(household: string, task: string, submission: string, _: ActionResult, form: FormData) {
  const input = z.object({ decision: z.enum(["approve", "reject"]), reason: z.string().trim().max(500) })
    .safeParse(Object.fromEntries(form));
  if (!input.success) return { error: "Choose a decision and use 500 characters or fewer for the reason." };
  if (input.data.decision === "reject" && !input.data.reason) return { error: "Explain why the chore needs rework." };
  const { client } = await requireIdentity();
  const { data, error } = await client.rpc("vote_on_chore", {
    target_household: household, target_submission: submission, verdict: input.data.decision, rejection_reason: input.data.reason,
  });
  const message = data === "approved" ? "Chore approved." : data === "rejected" ? "Chore returned for rework." : "Vote saved.";
  return result(error, task, message);
}
