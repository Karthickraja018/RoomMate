import { randomUUID } from "node:crypto";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { requireIdentity } from "@/lib/auth";
import { householdMembers } from "@/lib/dashboard-data";
import { amountInput, categorySuggestions, money, simplifyBalances } from "@/lib/finance";
import { getMembership } from "@/lib/households";
import { recordSettlement, resolveSettlement, saveExpense, saveExpenseCategory } from "./actions";
import { ExpenseFields } from "./expense-fields";

export const metadata = { title: "Expenses" };

export default async function Expenses() {
  const { client, userId } = await requireIdentity();
  const membership = await getMembership();
  if (!membership) redirect("/dashboard");
  const home = membership.household_id;
  const admin = membership.role === "admin";
  const [household, members, expenses, result, payments, categoryResult] = await Promise.all([
    client.from("households").select("time_zone").eq("id", home).single(),
    householdMembers(client, home),
    client.from("expenses").select("id,description,category,payer_id,total_paise,purchased_on")
      .eq("household_id", home).order("purchased_on", { ascending: false }).order("created_at", { ascending: false }).limit(50),
    client.rpc("household_balances", { target_household: home }),
    client.from("settlements").select("id,sender_id,receiver_id,amount_paise,state,recorded_by,created_at")
      .eq("household_id", home).order("created_at", { ascending: false }).limit(50),
    client.from("expense_categories").select("name,enabled").eq("household_id", home).order("name"),
  ]);
  if (household.error || expenses.error || result.error || payments.error || categoryResult.error) throw new Error("Could not load finances.");
  const categories = categorySuggestions(categoryResult.data);
  const balances = result.data as { member_id: string; net_paise: number }[];
  const name = (id: string) => members.find((member) => member.id === id)?.name ?? "Former roommate";
  const suggestions = simplifyBalances(balances);
  const ownSuggestion = suggestions.find((entry) => entry.sender === userId || entry.receiver === userId);
  const first = ownSuggestion ?? (admin ? suggestions[0] : undefined);
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: household.data.time_zone, dateStyle: "short" }).format(new Date());
  const expenseId = randomUUID();
  const settlementId = randomUUID();

  return (
    <>
      <h1 className="mb-6 text-4xl font-bold tracking-tight">Expenses</h1>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="grid gap-4">
          <section className="panel">
            <h2 className="section-title mb-3">Household balances</h2>
            <ul className="divide-y divide-[var(--line)]">
              {balances.map((balance) => (
                <li className="flex flex-wrap justify-between gap-2 py-2 text-sm" key={balance.member_id}>
                  <span className="font-semibold">{name(balance.member_id)}{balance.member_id === userId ? " (you)" : ""}</span>
                  <span className="muted">{balance.net_paise === 0 ? "Settled" : `${balance.net_paise > 0 ? "To receive" : "To pay"} ${money(Math.abs(balance.net_paise))}`}</span>
                </li>
              ))}
            </ul>
            {suggestions.length > 0 && (
              <div className="mt-4 rounded-lg bg-[var(--soft)] p-3">
                <h3 className="mb-1 text-sm font-semibold">Suggested payments</h3>
                <ul className="space-y-1 text-sm">{suggestions.map((entry) => (
                  <li key={`${entry.sender}-${entry.receiver}`}>{name(entry.sender)} pays {name(entry.receiver)} {money(entry.amount)}</li>
                ))}</ul>
              </div>
            )}
          </section>
          <section className="panel">
            <h2 className="section-title mb-3">Recent expenses</h2>
            {!expenses.data.length && <p className="muted text-sm">No expenses recorded yet.</p>}
            <ul className="divide-y divide-[var(--line)]">
              {expenses.data.map((expense) => (
                <li className="flex flex-wrap items-start justify-between gap-2 py-3" key={expense.id}>
                  <div>
                    <Link className="text-link" href={`/dashboard/expenses/${expense.id}`}>{expense.description}</Link>
                    <p className="muted text-sm">{expense.category} · {expense.purchased_on} · {name(expense.payer_id)}</p>
                  </div>
                  <span className="font-semibold">{money(expense.total_paise)}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>
        <div className="grid gap-4">
          <section className="panel">
            <h2 className="section-title mb-4">Record an expense</h2>
            <ActionForm action={saveExpense.bind(null, home, expenseId, null)} label="Save expense">
              <ExpenseFields formId={expenseId} members={members} viewer={userId} date={day} categories={categories} />
            </ActionForm>
            {admin && <details className="mt-4">
              <summary className="text-link cursor-pointer text-sm">Manage suggested categories</summary>
              <div className="mt-3">
                <ActionForm action={saveExpenseCategory.bind(null, home)} label="Save category" secondary>
                  <label className="field">Category name<input name="name" minLength={2} maxLength={60} required /></label>
                  <label className="flex items-center gap-2 text-sm"><input name="enabled" type="checkbox" defaultChecked /> Show in expense suggestions</label>
                </ActionForm>
                <p className="muted mt-2 text-sm">{categories.join(", ")}</p>
              </div>
            </details>}
          </section>
          <section className="panel">
            <h2 className="section-title mb-3">Settlements</h2>
            {first && (
              <ActionForm action={recordSettlement.bind(null, home, settlementId)} label="Save settlement" secondary>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="field">Sender
                    <select name="sender" required defaultValue={first.sender}>
                      {balances.filter((balance) => balance.net_paise < 0).map((entry) => <option key={entry.member_id} value={entry.member_id}>{name(entry.member_id)}</option>)}
                    </select>
                  </label>
                  <label className="field">Recipient
                    <select name="receiver" required defaultValue={first.receiver}>
                      {balances.filter((balance) => balance.net_paise > 0).map((entry) => <option key={entry.member_id} value={entry.member_id}>{name(entry.member_id)}</option>)}
                    </select>
                  </label>
                  <label className="field">Amount in ₹<input name="amount" type="number" step="0.01" min="0.01" required defaultValue={amountInput(first.amount)} /></label>
                  <label className="field">Status<select name="state"><option value="paid">Payment made</option><option value="request">Request payment</option></select></label>
                </div>
              </ActionForm>
            )}
            {payments.data.length === 0 && <p className="muted mt-3 text-sm">No payment history yet.</p>}
            <ul className="mt-3 divide-y divide-[var(--line)]">
              {payments.data.map((entry) => (
                <li className="py-3 text-sm" key={entry.id} id={`settlement-${entry.id}`}>
                  <p className="font-medium">{name(entry.sender_id)} → {name(entry.receiver_id)} · {money(entry.amount_paise)}</p>
                  <p className="muted">{entry.state}</p>
                  {entry.state === "requested" && (admin || [entry.sender_id, entry.receiver_id, entry.recorded_by].includes(userId)) && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      <ActionForm action={resolveSettlement.bind(null, home, entry.id, true)} label="Record as paid" secondary>{null}</ActionForm>
                      <ActionForm action={resolveSettlement.bind(null, home, entry.id, false)} label="Cancel request" secondary>{null}</ActionForm>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </>
  );
}
