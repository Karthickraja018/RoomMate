"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { uploadAttachment } from "@/lib/attachments";
import { requireIdentity } from "@/lib/auth";
import { decimalUnits, splitInput } from "@/lib/finance";

const errors = new Set([
  "This grocery item is already closed", "Choose a future shopping deadline", "Add groceries before requesting a shopper",
  "This household already has an open shopping chore", "You are unavailable for this chore",
  "This shopping chore is no longer available to you", "Only the assigned shopper can record this trip",
  "This trip has already been recorded", "Choose pending items with actual quantities and prices",
  "Enter a valid positive shopping total", "Percentages must add up to 100%", "Custom shares must add up to the expense total",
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
  const date = z.iso.date().safeParse(form.get("date"));
  const items = z.array(z.uuid()).min(1).max(100).safeParse(form.getAll("item"));
  const shares = splitInput(form);
  if (!date.success || !items.success || !shares) return { error: "Choose purchased items, a purchase date, and expense shares." };
  const purchased = [];
  for (const item of items.data) {
    const quantity = decimalUnits(form.get(`quantity-${item}`), 3);
    const price = decimalUnits(form.get(`price-${item}`));
    if (!quantity || quantity > 999999999999 || price === null) return { error: "Enter the quantity and price for every purchased item." };
    purchased.push({ item_id: item, actual_quantity: quantity / 1000, price_paise: price });
  }
  const { client, userId } = await requireIdentity();
  const receipt = await uploadAttachment(client, "expense-receipts", home, userId, form.get("receipt"));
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
