import { Lock, Plus } from "lucide-react";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { Modal } from "@/components/modal";
import { PageHead } from "@/components/page-head";
import { requireIdentity } from "@/lib/auth";
import { money, personalCategories } from "@/lib/finance";
import { getMembership } from "@/lib/households";
import { ExpenseTabs } from "../expense-tabs";
import { addPersonalExpense, deletePersonalExpense } from "./actions";

export const metadata = { title: "Private expenses" };

export default async function PersonalExpenses() {
  const { client, userId } = await requireIdentity();
  const membership = await getMembership();
  if (!membership) redirect("/dashboard");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: membership.time_zone }).format(new Date());
  const month = today.slice(0, 7);
  const rows = await client.from("personal_expenses").select("id,description,category,amount_paise,spent_on")
    .eq("owner_id", userId).order("spent_on", { ascending: false }).order("created_at", { ascending: false }).limit(100);
  if (rows.error) throw new Error("Could not load your expenses.");
  const thisMonth = rows.data.filter((row) => row.spent_on.startsWith(month));
  const total = thisMonth.reduce((sum, row) => sum + Number(row.amount_paise), 0);
  const byCategory = [...thisMonth.reduce((map, row) => map.set(row.category, (map.get(row.category) ?? 0) + Number(row.amount_paise)), new Map<string, number>())]
    .sort((a, b) => b[1] - a[1]);

  return (
    <>
      <PageHead title="Expenses">
        <Modal label="Add private expense" title="Add a private expense" kind="primary" icon={<Plus size={18} aria-hidden="true" />}>
          <ActionForm action={addPersonalExpense} label="Save privately">
            <label className="field">What was it for?<input name="description" required minLength={2} maxLength={150} placeholder="Haircut" /></label>
            <div className="form-grid">
              <label className="field">Amount in ₹<input name="amount" type="number" inputMode="decimal" min="0.01" step="0.01" required /></label>
              <label className="field">Date<input name="date" type="date" defaultValue={today} required /></label>
            </div>
            <label className="field">Category
              <select name="category" defaultValue={personalCategories[0]}>{personalCategories.map((category) => <option key={category}>{category}</option>)}</select>
            </label>
            <p className="hint">Only you can see this. It never changes what you owe or are owed.</p>
          </ActionForm>
        </Modal>
      </PageHead>
      <ExpenseTabs active="private" />
      <div className="stack">
        <section className="panel panel-tint">
          <p className="row-meta flex items-center gap-1"><Lock size={14} aria-hidden="true" />Only visible to you</p>
          <p className="page-title mt-1">{money(total)} this month</p>
          {byCategory.length > 0 && (
            <ul className="mt-3 grid gap-1 text-sm">
              {byCategory.map(([category, amount]) => <li key={category} className="flex justify-between"><span>{category}</span><strong>{money(amount)}</strong></li>)}
            </ul>
          )}
        </section>
        <ul className="panel panel-flush rows">
          {rows.data.length === 0 && <li className="empty">Nothing here yet. Add spending that is just yours, like a haircut or a train ticket.</li>}
          {rows.data.map((row) => (
            <li key={row.id}>
              <div className="row-main">
                <span className="grow">
                  <span className="row-title block">{row.description}</span>
                  <span className="row-meta block">{row.category} · {row.spent_on}</span>
                </span>
                <span className="font-bold">{money(Number(row.amount_paise))}</span>
                <ActionForm action={deletePersonalExpense.bind(null, row.id)} label="Delete" danger small toast>{null}</ActionForm>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
