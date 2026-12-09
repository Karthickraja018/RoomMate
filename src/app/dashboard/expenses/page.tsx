import { randomUUID } from "node:crypto";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Plus } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { Avatar } from "@/components/avatar";
import { PageHead } from "@/components/page-head";
import { requireIdentity } from "@/lib/auth";
import { householdMembers } from "@/lib/dashboard-data";
import { amountInput, categorySuggestions, money, simplifyBalances } from "@/lib/finance";
import { getMembership } from "@/lib/households";
import { recordSettlement, resolveSettlement, saveExpense, saveExpenseCategory } from "./actions";
import { ExpenseFields } from "./expense-fields";

export const metadata = { title: "Expenses" };

export default async function Expenses({ searchParams }: { searchParams: Promise<{ add?: string }> }) {
  const query = await searchParams;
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

  const mine = balances.find((balance) => balance.member_id === userId)?.net_paise ?? 0;
  const mineToPay = suggestions.filter((entry) => entry.sender === userId);
  const mineToGet = suggestions.filter((entry) => entry.receiver === userId);
  const requested: Record<string, string> = { paid: "Paid", requested: "Waiting for payment", cancelled: "Cancelled" };

  return (
    <>
      <PageHead title="Expenses" />
      <div className="split">
        <div className="stack">
          <section className={`panel panel-tint ${mine > 0 ? "tone-ok" : mine < 0 ? "tone-bad" : ""}`}>
            <p className="row-meta">Your balance</p>
            <p className="page-title mt-1">{mine > 0 ? `You’re owed ${money(mine)}` : mine < 0 ? `You owe ${money(-mine)}` : "You’re all settled up"}</p>
            {(mineToPay.length > 0 || mineToGet.length > 0) && (
              <ul className="mt-3 space-y-1 text-[.95rem]">
                {mineToPay.map((entry) => <li key={entry.receiver}>Pay <strong>{name(entry.receiver)}</strong> {money(entry.amount)}</li>)}
                {mineToGet.map((entry) => <li key={entry.sender}><strong>{name(entry.sender)}</strong> should pay you {money(entry.amount)}</li>)}
              </ul>
            )}
          </section>

          <details className="disclosure" open={query.add === "1"} id="add">
            <summary className="disclosure-bar primary"><Plus size={20} aria-hidden="true" />Record an expense</summary>
            <div className="disclosure-body">
              <div className="panel">
                <ActionForm action={saveExpense.bind(null, home, expenseId, null)} label="Save expense">
                  <ExpenseFields formId={expenseId} members={members} viewer={userId} date={day} categories={categories} />
                </ActionForm>
                {admin && <details className="disclosure disclosure-quiet mt-3">
                  <summary>Manage suggested categories</summary>
                  <div className="disclosure-body">
                    <ActionForm action={saveExpenseCategory.bind(null, home)} label="Save category" secondary small>
                      <label className="field">Category name<input name="name" minLength={2} maxLength={60} required /></label>
                      <label className="check"><input name="enabled" type="checkbox" defaultChecked /> Show in expense suggestions</label>
                    </ActionForm>
                    <p className="muted mt-2 text-sm">{categories.join(", ")}</p>
                  </div>
                </details>}
              </div>
            </div>
          </details>

          <section>
            <div className="section-head"><h2 className="section-title">Recent expenses</h2></div>
            <ul className="panel panel-flush rows">
              {!expenses.data.length && <li className="empty">No expenses yet. Record rent, bills, or anything you split.</li>}
              {expenses.data.map((expense) => (
                <li key={expense.id}>
                  <Link href={`/dashboard/expenses/${expense.id}`} className="row-link row-main">
                    <Avatar name={name(expense.payer_id)} id={expense.payer_id} size={36} />
                    <span className="grow">
                      <span className="row-title block">{expense.description}</span>
                      <span className="row-meta block">{name(expense.payer_id)} paid · {expense.category} · {expense.purchased_on}</span>
                    </span>
                    <span className="font-bold">{money(expense.total_paise)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <div className="stack">
          <section>
            <div className="section-head"><h2 className="section-title">Who owes what</h2></div>
            <ul className="panel panel-flush rows">
              {balances.map((balance) => (
                <li className="row-main" key={balance.member_id}>
                  <Avatar name={name(balance.member_id)} id={balance.member_id} size={34} />
                  <span className="grow row-title">{name(balance.member_id)}{balance.member_id === userId ? " (you)" : ""}</span>
                  <span className={`chip ${balance.net_paise > 0 ? "chip-ok" : balance.net_paise < 0 ? "chip-bad" : ""}`}>
                    {balance.net_paise === 0 ? "Settled" : `${balance.net_paise > 0 ? "Gets" : "Owes"} ${money(Math.abs(balance.net_paise))}`}
                  </span>
                </li>
              ))}
            </ul>
            {suggestions.length > 0 && (
              <div className="panel tone-info panel-tint mt-3">
                <h3 className="mb-1 font-semibold">Fewest payments to settle up</h3>
                <ul className="space-y-1 text-sm">{suggestions.map((entry) => (
                  <li key={`${entry.sender}-${entry.receiver}`}>{name(entry.sender)} pays {name(entry.receiver)} {money(entry.amount)}</li>
                ))}</ul>
              </div>
            )}
          </section>

          <section>
            <div className="section-head"><h2 className="section-title">Payments</h2></div>
            {first && (
              <details className="disclosure mb-3">
                <summary className="disclosure-bar">Record a payment</summary>
                <div className="disclosure-body">
                  <div className="panel">
                    <ActionForm action={recordSettlement.bind(null, home, settlementId)} label="Save payment">
                      <div className="form-grid">
                        <label className="field">From
                          <select name="sender" required defaultValue={first.sender}>
                            {balances.filter((balance) => balance.net_paise < 0).map((entry) => <option key={entry.member_id} value={entry.member_id}>{name(entry.member_id)}</option>)}
                          </select>
                        </label>
                        <label className="field">To
                          <select name="receiver" required defaultValue={first.receiver}>
                            {balances.filter((balance) => balance.net_paise > 0).map((entry) => <option key={entry.member_id} value={entry.member_id}>{name(entry.member_id)}</option>)}
                          </select>
                        </label>
                        <label className="field">Amount in ₹<input name="amount" type="number" inputMode="decimal" step="0.01" min="0.01" required defaultValue={amountInput(first.amount)} /></label>
                        <label className="field">What happened<select name="state"><option value="paid">Payment made</option><option value="request">Request payment</option></select></label>
                      </div>
                    </ActionForm>
                  </div>
                </div>
              </details>
            )}
            <ul className="panel panel-flush rows">
              {payments.data.length === 0 && <li className="empty">No payments yet.</li>}
              {payments.data.map((entry) => (
                <li key={entry.id} id={`settlement-${entry.id}`} className="scroll-mt-20">
                  <div className="row-main">
                    <span className="grow">
                      <span className="row-title block">{name(entry.sender_id)} → {name(entry.receiver_id)}</span>
                      <span className="row-meta block">{requested[entry.state] ?? entry.state}</span>
                    </span>
                    <span className="font-bold">{money(entry.amount_paise)}</span>
                  </div>
                  {entry.state === "requested" && (admin || [entry.sender_id, entry.receiver_id, entry.recorded_by].includes(userId)) && (
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <ActionForm action={resolveSettlement.bind(null, home, entry.id, true)} label="Mark as paid" small>{null}</ActionForm>
                      <ActionForm action={resolveSettlement.bind(null, home, entry.id, false)} label="Cancel request" secondary small>{null}</ActionForm>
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
