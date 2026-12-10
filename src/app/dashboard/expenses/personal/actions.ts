"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { requireIdentity } from "@/lib/auth";
import { decimalUnits } from "@/lib/finance";

export async function addPersonalExpense(_: ActionResult, form: FormData): Promise<ActionResult> {
  const input = z.object({
    description: z.string().trim().min(2).max(150), category: z.string().trim().min(2).max(60), date: z.iso.date(),
  }).safeParse(Object.fromEntries(form));
  const amount = decimalUnits(form.get("amount"));
  if (!input.success || !amount) return { error: "Check the description, amount and date." };
  const { client, userId } = await requireIdentity();
  const { error } = await client.from("personal_expenses").insert({
    owner_id: userId, description: input.data.description, category: input.data.category, amount_paise: amount, spent_on: input.data.date,
  });
  if (error) return { error: "Could not save your expense. Please try again." };
  revalidatePath("/dashboard/expenses/personal"); revalidatePath("/dashboard/expenses/insights");
  return { message: "Saved. Only you can see this." };
}

export async function deletePersonalExpense(id: string): Promise<ActionResult> {
  const { client, userId } = await requireIdentity();
  const { error } = await client.from("personal_expenses").delete().eq("id", id).eq("owner_id", userId);
  if (error) return { error: "Could not delete it. Please try again." };
  revalidatePath("/dashboard/expenses/personal"); revalidatePath("/dashboard/expenses/insights");
  return { message: "Deleted." };
}
