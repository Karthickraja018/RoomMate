"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { displayName, inviteCode, requireIdentity, siteOrigin } from "@/lib/auth";
import { decimalUnits } from "@/lib/finance";
import { featureKeys, isHouseholdFeature } from "@/lib/household-features";
import { getMembership, memberViewCookie } from "@/lib/households";
import { starterBillKeys, starterBills, starterChoreKeys, starterChores } from "@/lib/starter-kit";

const household = z.object({
  name: z.string().trim().min(2).max(80),
  timezone: z.string().trim().min(1).max(80),
});

function errorMessage(message: string) {
  // Business rules intentionally raise these messages. Keep implementation details private.
  const known = [
    "You already belong to a household", "Choose a valid time zone",
    "This household already has six active members", "This invitation is invalid or expired",
    "Sign in with the verified email address that received this invitation",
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
  revalidatePath("/dashboard"); revalidatePath("/dashboard/household");
  redirect("/dashboard");
}

export async function joinHousehold(_: ActionResult, form: FormData): Promise<ActionResult> {
  const input = inviteCode.safeParse(form.get("invite")?.toString().trim().toLowerCase());
  if (!input.success) return { error: "Enter the 32-character invitation code." };
  const { client } = await requireIdentity();
  const { error } = await client.rpc("join_household", { invite_code: input.data });
  if (error) return { error: errorMessage(error.message) };
  revalidatePath("/dashboard"); revalidatePath("/dashboard/household");
  redirect("/dashboard");
}

export async function createInvitation(householdId: string, _: ActionResult, form: FormData): Promise<ActionResult> {
  const { client } = await requireIdentity();
  const recipient = z.email().max(254).safeParse(form.get("email")?.toString().trim().toLowerCase());
  if (!recipient.success) return { error: "Enter a valid email address." };

  const apiKey = process.env.RESEND_API_KEY?.trim();
  const sender = process.env.ROOMMATE_INVITE_FROM?.trim();
  if (!apiKey || !sender) return { error: "Invitation email hasn’t been configured for this deployment." };

  const joinUrl = new URL("/join", siteOrigin());
  const { data, error } = await client.rpc("create_email_invitation", {
    target_household: householdId,
    email_address: recipient.data,
  });
  if (error) return { error: errorMessage(error.message) };
  const invitation = z.object({ code: inviteCode, household_name: z.string() }).safeParse(data);
  if (!invitation.success) return { error: "The invitation could not be generated." };

  const { code, household_name: householdName } = invitation.data;
  joinUrl.searchParams.set("invite", code);
  const inviteHash = createHash("sha256").update(code).digest("hex");
  const body = JSON.stringify({
    from: sender,
    to: [recipient.data],
    subject: "You’re invited to join a RoomMate household",
    text: `You’ve been invited to join ${householdName} on RoomMate.\n\n${joinUrl.href}\n\nCreate a RoomMate account (or sign in) using this email address, then select Join household. This link works once and expires in seven days.`,
  });
  const headers = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
    "Idempotency-Key": `household-invitation/${inviteHash}`,
  };

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST", headers, body, signal: AbortSignal.timeout(6_000),
    }).catch(() => null);
    if (response?.ok) {
      revalidatePath("/dashboard"); revalidatePath("/dashboard/household");
      return { message: `Invitation sent to ${recipient.data}.` };
    }
    if (response && response.status < 500 && response.status !== 409) {
      return { error: "The email service could not send this invitation. Check the address or try again later." };
    }
  }
  return { error: "Email delivery could not be confirmed. Check with your roommate before sending another invitation." };
}

/** A one-use link an administrator can send to a roommate by WhatsApp, with no email service involved. */
export async function createShareLink(householdId: string): Promise<ActionResult> {
  const { client } = await requireIdentity();
  const { data, error } = await client.rpc("create_invitation", { target_household: householdId });
  if (error) return { error: errorMessage(error.message) };
  const code = inviteCode.safeParse(data);
  if (!code.success) return { error: "The invitation could not be generated." };
  const link = new URL("/join", siteOrigin());
  link.searchParams.set("invite", code.data);
  revalidatePath("/dashboard/household");
  return { message: link.href };
}

const localDay = (zone: string, daysAhead: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date(Date.now() + daysAhead * 86_400_000));

/** Adds the ticked starter chores as recurring chores that share out turns automatically. */
export async function addStarterChores(householdId: string, _: ActionResult, form: FormData): Promise<ActionResult> {
  const keys = z.array(z.enum(starterChoreKeys)).min(1).safeParse(form.getAll("chore"));
  if (!keys.success) return { error: "Tick at least one chore." };
  const { client } = await requireIdentity();
  const [existing, home] = await Promise.all([
    client.from("task_templates").select("name").eq("household_id", householdId),
    client.from("households").select("time_zone").eq("id", householdId).single(),
  ]);
  if (existing.error || home.error) return { error: "Could not load your household." };
  const taken = new Set(existing.data.map((row) => row.name.trim().toLowerCase()));
  let added = 0;
  for (const chore of starterChores.filter((entry) => keys.data.includes(entry.key) && !taken.has(entry.name.toLowerCase()))) {
    const { error } = await client.rpc("save_task_template", {
      target_household: householdId, target_template: null, task_name: chore.name, task_description: "", task_category: chore.category,
      task_priority: "normal", points: chore.points, photo_required: false, local_due_time: chore.time, frequency: chore.recurrence,
      weekly_day: chore.weekday, first_day: localDay(home.data.time_zone, 1), enabled: true,
    });
    if (error) return { error: added ? `Added ${added}, then something went wrong. Check Chores, then try again.` : "The chores could not be added. Only an administrator can add them." };
    added += 1;
  }
  revalidatePath("/dashboard"); revalidatePath("/dashboard/chores");
  return { message: added ? `${added} recurring chore${added === 1 ? "" : "s"} added. Turns are shared out automatically.` : "Those chores are already set up." };
}

/** Adds the ticked bills, shared by everyone and paid by the administrator, who can change either later. */
export async function addStarterBills(householdId: string, _: ActionResult, form: FormData): Promise<ActionResult> {
  const keys = z.array(z.enum(starterBillKeys)).min(1).safeParse(form.getAll("bill"));
  if (!keys.success) return { error: "Tick at least one bill." };
  const { client, userId } = await requireIdentity();
  const existing = await client.from("recurring_bills").select("name").eq("household_id", householdId);
  if (existing.error) return { error: "Could not load your bills." };
  const taken = new Set(existing.data.map((row) => row.name.trim().toLowerCase()));
  let added = 0;
  for (const bill of starterBills.filter((entry) => keys.data.includes(entry.key) && !taken.has(entry.name.toLowerCase()))) {
    const raw = String(form.get(`amount-${bill.key}`) ?? "").trim();
    const amount = raw === "" ? null : decimalUnits(raw);
    const day = z.coerce.number().int().min(1).max(28).safeParse(form.get(`day-${bill.key}`));
    if ((raw !== "" && !amount) || !day.success) return { error: `Check the amount and due day for ${bill.name}.` };
    const { error } = await client.rpc("save_recurring_bill", {
      target_household: householdId, target_bill: null, bill_name: bill.name, bill_category: bill.category, bill_amount: amount,
      bill_payer: userId, bill_due_day: day.data, bill_members: [], bill_active: true,
    });
    if (error) return { error: added ? `Added ${added}, then something went wrong. Check Expenses, then try again.` : "The bills could not be added. Only an administrator can add them." };
    added += 1;
  }
  revalidatePath("/dashboard"); revalidatePath("/dashboard/expenses");
  return { message: added ? `${added} monthly bill${added === 1 ? "" : "s"} added.` : "Those bills are already set up." };
}

export async function updateName(_: ActionResult, form: FormData): Promise<ActionResult> {
  const { client, userId } = await requireIdentity();
  const input = displayName.safeParse(form.get("name"));
  if (!input.success) return { error: "Enter a name between 2 and 60 characters." };
  const { error } = await client.from("profiles").update({ display_name: input.data }).eq("id", userId);
  if (error) return { error: "The display name could not be saved." };
  revalidatePath("/dashboard"); revalidatePath("/dashboard/household");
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
  revalidatePath("/dashboard"); revalidatePath("/dashboard/household");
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
  revalidatePath("/dashboard"); revalidatePath("/dashboard/household");
  return { message: "Household settings saved." };
}

export async function setMemberView(enabled: boolean): Promise<ActionResult> {
  const { userId } = await requireIdentity();
  const membership = await getMembership();
  if (!membership?.isAdmin) return { error: "Only an administrator can switch views." };
  const cookieStore = await cookies();
  cookieStore.set(memberViewCookie, enabled ? `${membership.household_id}.${userId}` : "", {
    path: "/dashboard", httpOnly: true, sameSite: "lax", maxAge: enabled ? 60 * 60 * 24 * 30 : 0,
  });
  revalidatePath("/dashboard", "layout");
  return {};
}

export async function saveHouseholdFeatures(_: ActionResult, form: FormData): Promise<ActionResult> {
  const { client } = await requireIdentity();
  const membership = await getMembership();
  if (!membership?.adminView) return { error: "Switch to Admin view to change household features." };
  const enabled = form.getAll("features");
  if (!enabled.every(isHouseholdFeature)) return { error: "Check the selected features and try again." };
  const { error } = await client.rpc("set_household_features", {
    target_household: membership.household_id,
    disabled: featureKeys.filter((feature) => !enabled.includes(feature)),
  });
  if (error) return { error: "Couldn’t save household features. Try again." };
  revalidatePath("/dashboard", "layout");
  return { message: "Household features saved." };
}
