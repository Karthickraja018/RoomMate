"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { requireIdentity } from "@/lib/auth";

const localDateTime = z.union([
  z.literal(""),
  z.iso.datetime({ local: true, precision: -1 }).regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/),
]);
const availabilityInput = z.object({
  state: z.enum(["busy", "out", "unavailable", "leave"]),
  starts: localDateTime,
  ends: localDateTime,
  reason: z.string().trim().max(300),
});

function refreshHousehold() {
  revalidatePath("/dashboard/availability");
  revalidatePath("/dashboard/chores");
  revalidatePath("/dashboard/inbox");
}

const formErrors = new Set([
  "Choose a valid time in the household time zone",
  "Choose a future start time or leave it blank to start now",
  "The end time must be after the start time",
  "This period overlaps another availability entry",
]);

export async function saveAvailability(householdId: string, _: ActionResult, form: FormData): Promise<ActionResult> {
  const { client } = await requireIdentity();
  const input = availabilityInput.safeParse(Object.fromEntries(form));
  if (!input.success) return { error: "Check the availability status, times, and optional reason." };
  const { error } = await client.rpc("save_availability", {
    target_household: householdId,
    new_state: input.data.state,
    local_start: input.data.starts || null,
    local_end: input.data.ends || null,
    private_reason: input.data.reason || null,
  });
  if (error) return { error: formErrors.has(error.message) ? error.message : "Availability could not be saved." };
  refreshHousehold();
  return { message: "Availability saved." };
}

export async function becomeAvailable(householdId: string): Promise<ActionResult> {
  const { client } = await requireIdentity();
  const { error } = await client.rpc("save_availability", {
    target_household: householdId,
    new_state: "available",
    local_start: null,
    local_end: null,
    private_reason: null,
  });
  if (error) return { error: "Availability could not be updated." };
  refreshHousehold();
  return { message: "You are available now." };
}

export async function cancelAvailability(householdId: string, periodId: string): Promise<ActionResult> {
  const { client } = await requireIdentity();
  const { error } = await client.rpc("cancel_availability", {
    target_household: householdId,
    target_period: periodId,
  });
  if (error) return { error: "This availability entry could not be cancelled." };
  refreshHousehold();
  return { message: "Availability entry cancelled." };
}
