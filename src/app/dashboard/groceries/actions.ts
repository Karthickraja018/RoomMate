"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { uploadAttachment } from "@/lib/attachments";
import { requireIdentity } from "@/lib/auth";
import { decimalUnits, splitInput } from "@/lib/finance";
import { getMembership } from "@/lib/households";

const errors = new Set([
  "This grocery item is already closed", "Choose a future shopping deadline", "Add groceries before requesting a shopper",
  "This household already has an open shopping chore", "You are unavailable for this chore",
  "This shopping chore is no longer available to you", "Only the assigned shopper can record this trip",
  "This trip has already been recorded", "Choose pending items with actual quantities and prices",
  "Enter a valid positive shopping total", "Only the assigned shopper can tick items", "Enter a valid quantity and amount",
  "Only the cook can list groceries for this chore", "List between one and 30 groceries", "Check the grocery names, quantities and units", "Percentages must add up to 100%", "Custom shares must add up to the expense total",
  "This household feature is turned off",
]);

function refreshGroceryPages() {
  revalidatePath("/dashboard/groceries");
  revalidatePath("/dashboard/chores");
  revalidatePath("/dashboard/inbox");
  revalidatePath("/dashboard/expenses");
  revalidatePath("/dashboard/activity");
}

function result(error: { message: string } | null, message?: string): ActionResult {
  if (error) return { error: errors.has(error.message) ? error.message : "Could not save the grocery update." };
  refreshGroceryPages();
  return { message };
}

export async function saveItem(home: string, id: string | null, _: ActionResult, form: FormData) {
  const input = z.object({ name: z.string().trim().min(2).max(100), category: z.string().trim().min(2).max(60),
    unit: z.string().trim().min(1).max(24), notes: z.string().trim().max(350) }).safeParse(Object.fromEntries(form));
  const quantity = decimalUnits(form.get("quantity"), 3);
  const estimate = form.get("estimate");
  const estimatedCost = decimalUnits(estimate);
  if (!input.success || !quantity || quantity > 999999999999 || (estimate && estimatedCost === null)) {
    return { error: "Check the item details, quantity, and estimated cost." };
  }
  const { client } = await requireIdentity();
  const { error } = await client.rpc("save_grocery_item", {
    home, item: id, item_name: input.data.name, item_category: input.data.category, item_quantity: quantity / 1000,
    item_unit: input.data.unit, is_urgent: form.get("urgent") === "on", item_notes: input.data.notes, estimated_cost: estimatedCost,
  });
  return result(error, id ? "Grocery item updated." : "Grocery item added.");
}

export async function removeItem(home: string, item: string) {
  const { client } = await requireIdentity();
  const { error } = await client.rpc("remove_grocery_item", { home, item });
  return result(error, "Item removed.");
}

export async function requestShopping(home: string, _: ActionResult, form: FormData) {
  const input = z.object({ date: z.iso.date(), time: z.iso.time({ precision: -1 }) }).safeParse(Object.fromEntries(form));
  if (!input.success) return { error: "Choose a shopping deadline." };
  const { client } = await requireIdentity();
  const { error } = await client.rpc("request_grocery_chore", { home, shopping_date: input.data.date, due_time: input.data.time });
  return result(error, "Shopping chore posted.");
}

export async function claimShopping(home: string, task: string) {
  const { client } = await requireIdentity();
  const { error } = await client.rpc("claim_grocery_chore", { home, target_task: task });
  return result(error, "You took the shopping chore.");
}

export async function recordTrip(home: string, trip: string, task: string, _: ActionResult, form: FormData) {
  const { client, userId } = await requireIdentity();
  const membership = await getMembership();
  if (membership?.household_id !== home || membership.disabledFeatures.includes("groceries")) {
    return { error: "Groceries are unavailable for this flat." };
  }
  const expensesEnabled = !membership.disabledFeatures.includes("expenses");
  const date = z.iso.date().safeParse(form.get("date"));
  const items = z.array(z.uuid()).min(1).max(100).safeParse(form.getAll("item"));
  const shares = expensesEnabled ? splitInput(form) : { method: null, beneficiaries: null };
  if (!date.success || !items.success || !shares) return { error: "Check the purchased items, date, and any expense shares." };
  const purchased = [];
  for (const item of items.data) {
    const quantity = decimalUnits(form.get(`quantity-${item}`), 3);
    const price = expensesEnabled ? decimalUnits(form.get(`price-${item}`)) : 0;
    if (!quantity || quantity > 999999999999 || price === null) return { error: "Enter the quantity and price for every purchased item." };
    purchased.push({ item_id: item, actual_quantity: quantity / 1000, price_paise: price });
  }
  const receipt = expensesEnabled ? await uploadAttachment(client, "expense-receipts", home, userId, form.get("receipt")) : { path: null, error: null };
  if (receipt.error) return { error: receipt.error };
  const { error } = await client.rpc("record_shopping_trip", {
    home, trip_id: trip, target_task: task, shopping_date: date.data, purchased_items: purchased, ...shares, receipt: receipt.path,
  });
  if (error) {
    if (receipt.path) await client.storage.from("expense-receipts").remove([receipt.path]);
    return result(error);
  }
  refreshGroceryPages();
  revalidatePath(`/dashboard/chores/${task}`);
  redirect(`/dashboard/groceries?state=purchased#trip-${trip}`);
}

/** Ticks an item off while shopping, or unticks it, and keeps the amount spent on it. */
export async function pickItem(home: string, item: string, picked: boolean, quantity: number, amount: string): Promise<ActionResult> {
  const spent = amount.trim() === "" ? 0 : decimalUnits(amount);
  if (spent === null) return { error: "Enter the amount spent as a number, like 45 or 45.50." };
  const { client } = await requireIdentity();
  const { error } = await client.rpc("set_grocery_pick", {
    home, item, is_picked: picked, bought_quantity: picked ? quantity : null, spent_paise: picked ? spent : null,
  });
  if (error) return { error: errors.has(error.message) ? error.message : "Could not update the shopping list." };
  revalidatePath("/dashboard/groceries");
  return {};
}

/** The cook lists what a meal needs. Only the buyer on duty is told, or everyone if nobody is. */
export async function requestChoreGroceries(home: string, task: string, _: ActionResult, form: FormData): Promise<ActionResult> {
  const names = form.getAll("name").map(String);
  const quantities = form.getAll("quantity");
  const units = form.getAll("unit").map(String);
  const urgent = new Set(form.getAll("urgent").map(String));
  const wanted = [];
  for (const [index, raw] of names.entries()) {
    const name = z.string().trim().min(2).max(100).safeParse(raw);
    if (!raw.trim()) continue;
    const quantity = decimalUnits(quantities[index] ?? null, 3);
    if (!name.success || !quantity || quantity > 999999999000 || !units[index]) return { error: "Check each item’s name and quantity." };
    wanted.push({ name: name.data, quantity: quantity / 1000, unit: units[index], urgent: urgent.has(String(index)) });
  }
  if (!wanted.length) return { error: "Add at least one item." };
  const { client } = await requireIdentity();
  const { data, error } = await client.rpc("request_chore_groceries", { home, target_task: task, wanted });
  if (error) return { error: errors.has(error.message) ? error.message : "Could not send the grocery list." };
  refreshGroceryPages();
  revalidatePath(`/dashboard/chores/${task}`);
  return { message: data === 0 ? "Those items are already on the list." : `Sent ${data} item${data === 1 ? "" : "s"} to the shopping list.` };
}
