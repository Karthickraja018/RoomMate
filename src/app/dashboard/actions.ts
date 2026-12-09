"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { displayName, inviteCode, requireIdentity, siteOrigin } from "@/lib/auth";

const household = z.object({
  name: z.string().trim().min(2).max(80),
  timezone: z.string().trim().min(1).max(80),
});

function errorMessage(message: string) {
  // Business rules intentionally raise these messages. Keep implementation details private.
  const known = [
    "You already belong to a household", "Choose a valid time zone",
    "This household already has six active members", "This invitation is invalid or expired",
    "A household must keep at least one active administrator", "This member is inactive or unknown",
  ];
  return known.includes(message) ? message : "The update could not be saved. Please try again.";
}

export async function createHousehold(_: ActionResult, form: FormData): Promise<ActionResult> {
  const { client } = await requireIdentity();
  const values = household.safeParse(Object.fromEntries(form));
  if (!values.success) return { error: "Enter a household name and time zone." };
  const { error } = await client.rpc("create_household", {
    household_name: values.data.name, household_zone: values.data.timezone,
  });
  if (error) return { error: errorMessage(error.message) };
  revalidatePath("/dashboard");
  redirect("/dashboard");
}

export async function joinHousehold(_: ActionResult, form: FormData): Promise<ActionResult> {
  const input = inviteCode.safeParse(form.get("invite")?.toString().trim().toLowerCase());
  if (!input.success) return { error: "Enter the 32-character invitation code." };
  const { client } = await requireIdentity();
  const { error } = await client.rpc("join_household", { invite_code: input.data });
  if (error) return { error: errorMessage(error.message) };
  revalidatePath("/dashboard");
  redirect("/dashboard");
}

export async function createInvitation(householdId: string): Promise<ActionResult> {
  const { client } = await requireIdentity();
  const { data, error } = await client.rpc("create_invitation", { target_household: householdId });
  if (error) return { error: errorMessage(error.message) };
  const code = inviteCode.safeParse(data);
  if (!code.success) return { error: "The invitation could not be generated." };
  revalidatePath("/dashboard");
  return { message: new URL(`/join?invite=${code.data}`, siteOrigin()).toString() };
}

export async function updateName(_: ActionResult, form: FormData): Promise<ActionResult> {
  const { client, userId } = await requireIdentity();
  const input = displayName.safeParse(form.get("name"));
  if (!input.success) return { error: "Enter a name between 2 and 60 characters." };
  const { error } = await client.from("profiles").update({ display_name: input.data }).eq("id", userId);
  if (error) return { error: "The display name could not be saved." };
  revalidatePath("/dashboard");
  return { message: "Display name saved." };
}

export async function manageMember(householdId: string, memberId: string, _: ActionResult, form: FormData): Promise<ActionResult> {
  const { client } = await requireIdentity();
  const operation = z.enum(["promote", "demote", "deactivate"]).safeParse(form.get("operation"));
  if (!operation.success) return { error: "Choose a valid operation." };
  const { error } = await client.rpc("manage_household_member", {
    target_household: householdId, target_user: memberId, operation: operation.data,
  });
  if (error) return { error: errorMessage(error.message) };
  revalidatePath("/dashboard");
  return { message: "Membership updated." };
}

const settings = household.extend({
  verification: z.enum(["single", "majority"]),
  replacement: z.coerce.number().int().min(5).max(1440),
});

export async function saveSettings(householdId: string, _: ActionResult, form: FormData): Promise<ActionResult> {
  const { client } = await requireIdentity();
  const input = settings.safeParse(Object.fromEntries(form));
  if (!input.success) return { error: "Check the name, time zone and replacement window." };
  const { error } = await client.rpc("update_household_settings", {
    target_household: householdId,
    household_name: input.data.name,
    household_zone: input.data.timezone,
    review_mode: input.data.verification,
    response_minutes: input.data.replacement,
  });
  if (error) return { error: errorMessage(error.message) };
  revalidatePath("/dashboard");
  return { message: "Household settings saved." };
}
