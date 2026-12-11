"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { requireIdentity } from "@/lib/auth";

export async function readInbox(householdId: string): Promise<ActionResult> {
  const { client } = await requireIdentity();
  const { error } = await client.rpc("read_chore_notifications", { target_household: householdId });
  if (error) return { error: "Notifications could not be marked as read." };
  revalidatePath("/dashboard", "layout");
  return { message: "Notifications marked as read." };
}

export async function saveNoticePreferences(home: string, _: ActionResult, form: FormData): Promise<ActionResult> {
  const time = z.union([z.literal(""), z.iso.time({ precision: -1 })]);
  const parsed = z.object({
    tone: z.enum(["plain", "playful", "bold"]), start: time, end: time, minutes: z.coerce.number().int().min(0).max(120),
  }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: "Check your notification preferences." };
  const { tone, start, end, minutes } = parsed.data;
  if (Boolean(start) !== Boolean(end) || (start && start === end)) return { error: "Use two different quiet-hour times or leave both blank." };
  const { client } = await requireIdentity();
  const { error } = await client.rpc("save_notification_preferences", {
    home, notice_tone: tone, sound_enabled: form.get("sound") === "on",
    quiet_from: start || null, quiet_to: end || null, cooldown: minutes,
  });
  if (error) return { error: "Could not save notification preferences." };
  revalidatePath("/dashboard", "layout");
  return { message: "Notification preferences saved." };
}
