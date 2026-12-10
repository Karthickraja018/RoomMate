"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { uploadAttachment } from "@/lib/attachments";
import { requireIdentity } from "@/lib/auth";
import { decimalUnits, splitInput } from "@/lib/finance";

const errors = new Set([
  "Enter a valid amount and split method", "Choose distinct eligible beneficiaries with valid shares",
  "Percentages must add up to 100%", "Custom shares must add up to the expense total", "Enter a positive total for the shares",
  "This expense changed. Reload it before editing", "The total, buyer, and date come from the linked shopping trip",
  "The payment exceeds the outstanding payable or receivable balance", "This settlement request is closed",
]);

function result(error: { message: string } | null, message: string): ActionResult {
  if (error) return { error: errors.has(error.message) ? error.message : "Could not save the financial record." };
  revalidatePath("/dashboard/expenses");
  revalidatePath("/dashboard/inbox");
  revalidatePath("/dashboard/activity");
  return { message };
}

export async function saveExpense(home: string, id: string, revision: number | null, _: ActionResult, form: FormData) {
  const parsed = z.object({
    description: z.string().trim().min(2).max(150), category: z.string().trim().min(2).max(60),
    payer: z.uuid(), date: z.iso.date(),
  }).safeParse(Object.fromEntries(form));
  const total = decimalUnits(form.get("amount"));
  const shares = splitInput(form);
  if (!parsed.success || !total || !shares) return { error: "Check the expense, amount, and roommate shares." };
  const { client, userId } = await requireIdentity();
  const receipt = await uploadAttachment(client, "expense-receipts", home, userId, form.get("receipt"));
  if (receipt.error) return { error: receipt.error };
  const { error } = await client.rpc("save_household_expense", {
    target_household: home, target_expense: id, expected_revision: revision,
    expense_description: parsed.data.description, expense_category: parsed.data.category, amount_paise: total,
    payer: parsed.data.payer, purchase_day: parsed.data.date, ...shares, attachment: receipt.path,
  });
  if (error && receipt.path) await client.storage.from("expense-receipts").remove([receipt.path]);
  if (!error) revalidatePath(`/dashboard/expenses/${id}`);
  return result(error, revision ? "Expense updated." : "Expense recorded.");
}

/** Turns an unexpected failure into a message inside the form, so one bad save never takes the whole page down. */
async function guarded(work: () => Promise<ActionResult>): Promise<ActionResult> {
  try {
    return await work();
  } catch (error) {
    // Next.js uses thrown values for redirects and not-found, which must keep working.
    if (typeof error === "object" && error !== null && "digest" in error) throw error;
    console.error("Finance action failed", error);
    return { error: "Could not save the payment. Please try again in a moment." };
  }
}

export async function recordSettlement(home: string, id: string, _: ActionResult, form: FormData) {
  return guarded(() => recordSettlementUnsafe(home, id, form));
}

async function recordSettlementUnsafe(home: string, id: string, form: FormData): Promise<ActionResult> {
  const parsed = z.object({ sender: z.uuid(), receiver: z.uuid(), state: z.enum(["request", "paid"]) })
    .safeParse(Object.fromEntries(form));
  const amount = decimalUnits(form.get("amount"));
  if (!parsed.success || !amount || parsed.data.sender === parsed.data.receiver) return { error: "Choose two roommates and enter a positive amount." };
  const { client } = await requireIdentity();
  const { error } = await client.rpc("record_settlement", {
    target_household: home, target_settlement: id, sender: parsed.data.sender, receiver: parsed.data.receiver,
    amount, request_only: parsed.data.state === "request",
  });
  return result(error, parsed.data.state === "request" ? "Payment requested." : "Payment recorded.");
}

async function settle(home: string, id: string, sender: string, receiver: string, amount: number | null): Promise<ActionResult> {
  const ids = z.object({ id: z.uuid(), sender: z.uuid(), receiver: z.uuid() }).safeParse({ id, sender, receiver });
  if (!ids.success || sender === receiver || amount === null || !Number.isSafeInteger(amount) || amount < 1) {
    return { error: "Enter an amount greater than zero." };
  }
  const { client } = await requireIdentity();
  const { error } = await client.rpc("record_settlement", {
    target_household: home, target_settlement: id, sender, receiver, amount, request_only: false,
  });
  return result(error, "Payment recorded.");
}

/** One tap: the suggested payment between two roommates has been made. The database re-checks the amount against the balances. */
export async function markPaid(home: string, id: string, sender: string, receiver: string, amount: number): Promise<ActionResult> {
  return guarded(() => settle(home, id, sender, receiver, amount));
}

/** For when only part of the suggested amount was paid, or a different amount. */
export async function markPaidAmount(home: string, id: string, sender: string, receiver: string, _: ActionResult, form: FormData): Promise<ActionResult> {
  return guarded(() => settle(home, id, sender, receiver, decimalUnits(form.get("amount"))));
}

export async function resolveSettlement(home: string, id: string, paid: boolean) {
  return guarded(async () => {
    const { client } = await requireIdentity();
    const { error } = await client.rpc("resolve_settlement", { target_household: home, target_settlement: id, paid });
    return result(error, paid ? "Payment recorded." : "Request cancelled.");
  });
}

export async function saveExpenseCategory(home: string, _: ActionResult, form: FormData) {
  const name = z.string().trim().min(2).max(60).safeParse(form.get("name"));
  if (!name.success) return { error: "Enter a category name between 2 and 60 characters." };
  const { client } = await requireIdentity();
  const { error } = await client.rpc("save_expense_category", {
    home, category_name: name.data, category_enabled: form.get("enabled") === "on",
  });
  return result(error, "Expense category updated.");
}
