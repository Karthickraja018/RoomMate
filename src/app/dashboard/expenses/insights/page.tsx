import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHead } from "@/components/page-head";
import { requireIdentity } from "@/lib/auth";
import { householdMembers } from "@/lib/dashboard-data";
import { money } from "@/lib/finance";
import { getMembership } from "@/lib/households";
import { buildSlices, monthLabel, monthOf, recentMonths } from "@/lib/insights";
import { ExpenseTabs } from "../expense-tabs";
import { Columns, PersonBars, Pie } from "./charts";

export const metadata = { title: "Expense insights" };

export default async function Insights({ searchParams }: { searchParams: Promise<{ month?: string; view?: string }> }) {
  const query = await searchParams;
  const { client, userId } = await requireIdentity();
  const membership = await getMembership();
  if (!membership) redirect("/dashboard");
  const home = membership.household_id;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: membership.time_zone }).format(new Date());
  const months = recentMonths(monthOf(today));
  const month = months.includes(query.month ?? "") ? query.month! : months[months.length - 1];
  const mine = query.view === "mine";
  const since = `${months[0]}-01`;

  const [people, expenses, shares, personal] = await Promise.all([
    householdMembers(client, home),
    client.from("expenses").select("id,category,payer_id,total_paise,purchased_on").eq("household_id", home).gte("purchased_on", since).limit(2000),
    client.from("expense_shares").select("expense_id,share_paise").eq("household_id", home).eq("member_id", userId).limit(4000),
    client.from("personal_expenses").select("category,amount_paise,spent_on").eq("owner_id", userId).gte("spent_on", since).limit(2000),
  ]);
  if (expenses.error || shares.error || personal.error) throw new Error("Could not load insights.");
  const myShare = new Map(shares.data.map((row) => [row.expense_id as string, Number(row.share_paise)]));
  const name = (id: string) => people.find((person) => person.id === id)?.name ?? "Former roommate";

  // What each expense counts for in this view: the whole bill for the household, or only your own share.
  const entries = [
    ...expenses.data.map((row) => ({ month: monthOf(row.purchased_on), category: row.category as string, value: mine ? myShare.get(row.id) ?? 0 : Number(row.total_paise) })),
    ...(mine ? personal.data.map((row) => ({ month: monthOf(row.spent_on), category: `Private: ${row.category}`, value: Number(row.amount_paise) })) : []),
  ].filter((entry) => entry.value > 0);
  const inMonth = entries.filter((entry) => entry.month === month);
  const totals = inMonth.reduce((map, entry) => map.set(entry.category, (map.get(entry.category) ?? 0) + entry.value), new Map<string, number>());
  const slices = buildSlices(totals);
  const total = inMonth.reduce((sum, entry) => sum + entry.value, 0);
  const trend = months.map((key) => ({ label: monthLabel(key), value: entries.filter((entry) => entry.month === key).reduce((sum, entry) => sum + entry.value, 0) }));

  const monthExpenses = expenses.data.filter((row) => monthOf(row.purchased_on) === month);
  const householdTotal = monthExpenses.reduce((sum, row) => sum + Number(row.total_paise), 0);
  const yourShare = monthExpenses.reduce((sum, row) => sum + (myShare.get(row.id) ?? 0), 0);
  const youPaid = monthExpenses.filter((row) => row.payer_id === userId).reduce((sum, row) => sum + Number(row.total_paise), 0);
  const privateTotal = personal.data.filter((row) => monthOf(row.spent_on) === month).reduce((sum, row) => sum + Number(row.amount_paise), 0);
  const paidBy = [...monthExpenses.reduce((map, row) => map.set(row.payer_id, (map.get(row.payer_id) ?? 0) + Number(row.total_paise)), new Map<string, number>())]
    .map(([id, value]) => ({ label: name(id), value })).sort((a, b) => b.value - a.value);

  const tiles = mine
    ? [{ label: "Your shared share", value: money(yourShare) }, { label: "Private spending", value: money(privateTotal) }, { label: "Total for you", value: money(yourShare + privateTotal) }]
    : [{ label: "Household spent", value: money(householdTotal) }, { label: "Your share", value: money(yourShare) }, { label: "You paid", value: money(youPaid) }];
  const link = (next: { month?: string; view?: string }) => {
    const params = new URLSearchParams({ month, ...(mine ? { view: "mine" } : {}), ...next });
    if (next.view === "household") params.delete("view");
    return `/dashboard/expenses/insights?${params}`;
  };

  return (
    <>
      <PageHead title="Expenses" />
      <ExpenseTabs active="insights" />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {months.slice().reverse().map((key) => (
          <Link key={key} href={link({ month: key })} aria-current={key === month ? "page" : undefined}
            className={`button button-small${key === month ? "" : " button-secondary"}`}>{monthLabel(key)}</Link>
        ))}
      </div>
      <div className="mb-4 flex gap-2">
        <Link href={link({ view: "household" })} className={`button button-small${mine ? " button-secondary" : ""}`}>The household</Link>
        <Link href={link({ view: "mine" })} className={`button button-small${mine ? "" : " button-secondary"}`}>Me, including private</Link>
      </div>
      <div className="stack">
        <dl className="tiles">
          {tiles.map((tile) => <div className="tile" key={tile.label}><dt>{tile.label}</dt><dd>{tile.value}</dd></div>)}
        </dl>
        <section className="panel">
          <h2 className="section-title mb-1">Spending by category, {monthLabel(month, true)}</h2>
          <p className="muted mb-3 text-sm">{mine ? "Your share of shared bills plus your private spending." : "Everything the household spent, before it is split."}</p>
          {slices.length === 0 ? <p className="empty">No expenses in this month.</p> : (
            <>
              <Pie slices={slices} centre={money(total).replace(/\.00$/, "")} title={`Spending by category for ${monthLabel(month, true)}`} />
              <details className="disclosure disclosure-quiet mt-3">
                <summary>Show as a table</summary>
                <table className="mt-2 w-full text-sm">
                  <thead><tr><th className="text-left">Category</th><th className="text-right">Share</th><th className="text-right">Amount</th></tr></thead>
                  <tbody>{slices.map((slice) => <tr key={slice.label}><td>{slice.label}</td><td className="text-right">{slice.percent}%</td><td className="text-right">{money(slice.value)}</td></tr>)}</tbody>
                </table>
              </details>
            </>
          )}
        </section>
        <section className="panel">
          <h2 className="section-title mb-2">Last six months</h2>
          <Columns items={trend} title={`${mine ? "Your" : "Household"} spending over the last six months`} />
        </section>
        {!mine && paidBy.length > 0 && (
          <section className="panel">
            <h2 className="section-title mb-2">Who paid, {monthLabel(month, true)}</h2>
            <PersonBars rows={paidBy} />
            <p className="hint mt-2">Paying more than your share is fine. Balances on the Shared tab settle the difference.</p>
          </section>
        )}
      </div>
    </>
  );
}
