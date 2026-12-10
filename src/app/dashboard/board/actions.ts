"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { requireIdentity } from "@/lib/auth";

const errors = new Set([
  "Only an administrator can pin a notice", "A poll needs two to six different options", "Write between 2 and 500 characters",
  "This poll is closed", "This poll does not exist", "Choose one of the options", "This notice does not exist",
  "Only the author or an administrator can change this notice",
]);

function result(error: { message: string } | null, message: string): ActionResult {
  if (error) return { error: errors.has(error.message) ? error.message : "Could not save that. Please try again." };
  revalidatePath("/dashboard/board"); revalidatePath("/dashboard/activity"); revalidatePath("/dashboard/inbox");
  return { message };
}

export async function postNotice(home: string, _: ActionResult, form: FormData): Promise<ActionResult> {
  const input = z.object({ kind: z.enum(["note", "poll"]), body: z.string().trim().min(2).max(500) }).safeParse(Object.fromEntries(form));
  if (!input.success) return { error: "Write between 2 and 500 characters." };
  const choices = form.getAll("option").map((value) => String(value).trim()).filter(Boolean);
  const { client } = await requireIdentity();
  const { error } = await client.rpc("post_notice", {
    home, notice_kind: input.data.kind, notice_body: input.data.body, choices: input.data.kind === "poll" ? choices : [], pin: form.get("pin") === "on",
  });
  return result(error, input.data.kind === "poll" ? "Poll posted. Your roommates have been told." : "Posted. Your roommates have been told.");
}

export async function votePoll(home: string, notice: string, option: string): Promise<ActionResult> {
  const { client } = await requireIdentity();
  const { error } = await client.rpc("vote_poll", { home, target_notice: notice, chosen: option });
  return result(error, "Vote saved.");
}

export async function manageNotice(home: string, notice: string, operation: "pin" | "unpin" | "close" | "delete"): Promise<ActionResult> {
  const { client } = await requireIdentity();
  const { error } = await client.rpc("manage_notice", { home, target_notice: notice, operation });
  return result(error, operation === "delete" ? "Deleted." : operation === "close" ? "Poll closed." : "Updated.");
}
