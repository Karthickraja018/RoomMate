import { randomUUID } from "node:crypto";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Plus } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { Modal } from "@/components/modal";
import { Avatar } from "@/components/avatar";
import { PageHead } from "@/components/page-head";
import { requireIdentity } from "@/lib/auth";
import { householdMembers } from "@/lib/dashboard-data";
import { amountInput, categorySuggestions, money, simplifyBalances, upiLink } from "@/lib/finance";
import { getMembership } from "@/lib/households";
import { confirmPayment, deleteBill, markPaid, markPaidAmount, cancelPayment, resolveSettlement, saveBill, saveExpense, saveExpenseCategory, saveUpiId } from "./actions";
import { BillFields, type Bill } from "./bill-fields";
import { ExpenseTabs } from "./expense-tabs";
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
  const [profiles, billResult] = await Promise.all([
    client.from("profiles").select("id,upi_id").in("id", members.map((member) => member.id)),
    client.from("recurring_bills").select("id,name,category,amount_paise,payer_id,due_day,member_ids,active").eq("household_id", home).order("due_day"),
  ]);
  if (profiles.error || billResult.error) throw new Error("Could not load payment details.");
  const upiOf = (person: string) => profiles.data.find((entry) => entry.id === person)?.upi_id ?? null;
  const myUpi = upiOf(userId);
  const bills = billResult.data as Bill[];
  const categories = categorySuggestions(categoryResult.data);
  const balances = result.data as { member_id: string; net_paise: number }[];
  const name = (id: string) => members.find((member) => member.id === id)?.name ?? "Former roommate";
  const suggestions = simplifyBalances(balances);
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: household.data.time_zone, dateStyle: "short" }).format(new Date());
  const expenseId = randomUUID();
  // One id per suggested payment, so tapping Paid twice records it once.
  const paymentIds = new Map(suggestions.map((entry) => [`${entry.sender}-${entry.receiver}`, { paid: randomUUID(), other: randomUUID() }]));
  type Suggestion = { sender: string; receiver: string; amount: number };
  const waiting = (entry: Suggestion) => payments.data.find((payment) =>
    payment.state === "sent" && payment.sender_id === entry.sender && payment.receiver_id === entry.receiver);
  const confirmButtons = (payment: { id: string }) => (
    <div className="flex shrink-0 items-center gap-2">
      <ActionForm action={confirmPayment.bind(null, home, payment.id, true)} label="Yes, received" small toast>{null}</ActionForm>
      <ActionForm action={confirmPayment.bind(null, home, payment.id, false)} label="Not received" secondary small toast>{null}</ActionForm>
    </div>
  );
  const otherAmount = (entry: Suggestion, id: string) => (
    <Modal label="Other amount" title="Pay a different amount" kind="link">
      <ActionForm action={markPaidAmount.bind(null, home, id, entry.sender, entry.receiver)} label={entry.sender === userId ? "Send for confirmation" : "Record payment"}>
        <p className="text-sm"><strong>{name(entry.sender)}</strong> pays <strong>{name(entry.receiver)}</strong>. The suggested amount is {money(entry.amount)}.</p>
        <label className="field">Amount paid in ₹
          <input name="amount" type="number" inputMode="decimal" step="0.01" min="0.01" max={amountInput(entry.amount)} required defaultValue={amountInput(entry.amount)} />
        </label>
        <p className="hint">Use this when only part was paid. The rest stays on the balance.</p>
      </ActionForm>
    </Modal>
  );
  // What each person can do about one suggested payment. Tapping twice records it once, because each has its own id.
  const paidButton = (entry: Suggestion) => {
    const ids = paymentIds.get(`${entry.sender}-${entry.receiver}`)!;
    const pending = waiting(entry);
    if (pending) {
      return entry.receiver === userId || admin ? confirmButtons(pending)
        : <span className="chip chip-warn">Waiting for {name(entry.receiver)} to confirm</span>;
    }
    const upi = upiOf(entry.receiver);
    return (
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {entry.sender === userId && upi && (
          <a className="button button-small" href={upiLink(upi, name(entry.receiver), entry.amount)}>Pay {money(entry.amount)} via UPI</a>
        )}
        {otherAmount(entry, ids.other)}
        <ActionForm action={markPaid.bind(null, home, ids.paid, entry.sender, entry.receiver, entry.amount)}
          label={entry.sender === userId ? "I’ve paid" : entry.receiver === userId ? "Received" : "Paid"} small secondary={entry.sender === userId && Boolean(upi)} toast>{null}</ActionForm>
      </div>
    );
  };

  const mine = balances.find((balance) => balance.member_id === userId)?.net_paise ?? 0;
  const mineToPay = suggestions.filter((entry) => entry.sender === userId);
  const mineToGet = suggestions.filter((entry) => entry.receiver === userId);
  const requested: Record<string, string> = { completed: "Paid", paid: "Paid", sent: "Waiting for confirmation", requested: "Waiting for payment", cancelled: "Cancelled" };

  return (
    <>
      <PageHead title="Expenses">
        <Modal label="Add expense" title="Add an expense" kind="primary" icon={<Plus size={18} aria-hidden="true" />} defaultOpen={query.add === "1"}>
          <ActionForm action={saveExpense.bind(null, home, expenseId, null)} label="Save expense">
            <ExpenseFields formId={expenseId} members={members} viewer={userId} date={day} categories={categories} />
          </ActionForm>
        </Modal>
      </PageHead>
      <ExpenseTabs active="shared" />
      <div className="split">
        <div className="stack">
          <section className={`panel panel-tint ${mine > 0 ? "tone-ok" : mine < 0 ? "tone-bad" : ""}`}>
            <p className="row-meta">Your balance</p>
            <p className="page-title mt-1">{mine > 0 ? `You’re owed ${money(mine)}` : mine < 0 ? `You owe ${money(-mine)}` : "You’re all settled up"}</p>
            {(mineToPay.length > 0 || mineToGet.length > 0) && (
              <ul className="mt-3 space-y-1 text-[.95rem]">
                {mineToPay.map((entry) => <li key={entry.receiver} className="flex flex-wrap items-center justify-between gap-3"><span>Pay <strong>{name(entry.receiver)}</strong> {money(entry.amount)}</span>{paidButton(entry)}</li>)}
                {mineToGet.map((entry) => <li key={entry.sender} className="flex flex-wrap items-center justify-between gap-3"><span><strong>{name(entry.sender)}</strong> should pay you {money(entry.amount)}</span>{paidButton(entry)}</li>)}
              </ul>
            )}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>{myUpi ? <>Your UPI ID: <strong>{myUpi}</strong></> : "Add your UPI ID so roommates can pay you in one tap."}</span>
              <Modal label={myUpi ? "Edit" : "Add UPI ID"} title="Your UPI ID" kind="link">
                <ActionForm action={saveUpiId} label="Save">
                  <label className="field">UPI ID
                    <input name="upi" defaultValue={myUpi ?? ""} maxLength={130} placeholder="name@bank" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
                  </label>
                  <p className="hint">Only people in your household see this, so they can pay you. Leave it empty to remove it.</p>
                </ActionForm>
              </Modal>
            </div>
          </section>

          <section>
            <div className="section-head">
              <h2 className="section-title">Recent expenses</h2>
              {admin && (
                <Modal label="Categories" title="Expense categories" kind="link">
                  <ActionForm action={saveExpenseCategory.bind(null, home)} label="Save category">
                    <label className="field">Category name<input name="name" minLength={2} maxLength={60} required placeholder="Pet supplies" /></label>
                    <label className="check"><input name="enabled" type="checkbox" defaultChecked /> Show in the category list</label>
                    <p className="hint">Current: {categories.join(", ")}</p>
                  </ActionForm>
                </Modal>
              )}
            </div>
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
                <ul className="space-y-2 text-sm">{suggestions.map((entry) => {
                  const involved = entry.sender === userId || entry.receiver === userId;
                  return (
                    <li key={`${entry.sender}-${entry.receiver}`} className="flex items-center justify-between gap-3">
                      <span>{name(entry.sender)} pays {name(entry.receiver)} {money(entry.amount)}</span>
                      {admin && !involved && paidButton(entry)}
                    </li>
                  );
                })}</ul>
              </div>
            )}
          </section>

          <section>
            <div className="section-head">
              <h2 className="section-title">Monthly bills</h2>
              {admin && (
                <Modal label="Add" title="Add a monthly bill" small icon={<Plus size={16} aria-hidden="true" />}>
                  <ActionForm action={saveBill.bind(null, home, null)} label="Save bill"><BillFields members={members} viewer={userId} categories={categories} /></ActionForm>
                </Modal>
              )}
            </div>
            <ul className="panel panel-flush rows">
              {!bills.length && <li className="empty">{admin ? "Add rent, wifi or electricity once and RoomMate creates it every month and reminds everyone." : "An admin can add rent, wifi or electricity so it repeats every month."}</li>}
              {bills.map((bill) => (
                <li key={bill.id} className="row-main">
                  <span className="grow">
                    <span className="row-title block">{bill.name}{!bill.active && " (paused)"}</span>
                    <span className="row-meta block">
                      {bill.amount_paise ? money(bill.amount_paise) : "Amount changes each month"} · due on day {bill.due_day} · {name(bill.payer_id)} pays · {bill.member_ids.length === 0 ? "shared by everyone" : `shared by ${bill.member_ids.length}`}
                    </span>
                  </span>
                  {admin && (
                    <Modal label="Edit" title="Edit monthly bill" kind="link">
                      <div className="grid gap-4">
                        <ActionForm action={saveBill.bind(null, home, bill.id)} label="Save changes"><BillFields bill={bill} members={members} viewer={userId} categories={categories} /></ActionForm>
                        <ActionForm action={deleteBill.bind(null, home, bill.id)} label="Delete this bill" danger small>{null}</ActionForm>
                      </div>
                    </Modal>
                  )}
                </li>
              ))}
            </ul>
          </section>

          <section>
            <div className="section-head"><h2 className="section-title">Payments</h2></div>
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
                  {entry.state === "sent" && (entry.receiver_id === userId || admin) && <div className="mt-2">{confirmButtons(entry)}</div>}
                  {entry.state === "requested" && (admin || [entry.sender_id, entry.receiver_id, entry.recorded_by].includes(userId)) && (
                    <div className="mt-2"><ActionForm action={resolveSettlement.bind(null, home, entry.id, true)} label="Mark as paid" small toast>{null}</ActionForm></div>
                  )}
                  {["requested", "sent"].includes(entry.state) && (admin || [entry.sender_id, entry.receiver_id, entry.recorded_by].includes(userId)) && (
                    <div className="mt-2"><ActionForm action={cancelPayment.bind(null, home, entry.id)} label="Cancel this payment" secondary small toast>{null}</ActionForm></div>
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
