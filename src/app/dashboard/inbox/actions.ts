"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/lib/action-result";
import { requireIdentity } from "@/lib/auth";

export async function readInbox(householdId: string): Promise<ActionResult> {
  const { client } = await requireIdentity();
  const { error } = await client.rpc("read_chore_notifications", { target_household: householdId });
  if (error) return { error: "Notifications could not be marked as read." };
  revalidatePath("/dashboard/inbox");
  return { message: "Notifications marked as read." };
}
