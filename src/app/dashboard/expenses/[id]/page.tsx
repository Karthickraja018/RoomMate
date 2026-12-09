import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { ActionForm } from "@/components/action-form";
import { requireIdentity } from "@/lib/auth";
import { householdMembers } from "@/lib/dashboard-data";
import { categorySuggestions, money, splitMethods, type SplitMethod } from "@/lib/finance";
import { getMembership } from "@/lib/households";
import { saveExpense } from "../actions";
import { ExpenseFields } from "../expense-fields";

export const metadata = { title: "Expense details" };

export default async function ExpenseDetails({ params }: { params: Promise<{ id: string }> }) {
  const parsed = z.uuid().safeParse((await params).id);
  if (!parsed.success) notFound();
  const { client, userId } = await requireIdentity();
  const membership = await getMembership();
  if (!membership) redirect("/dashboard");
  const home = membership.household_id;
  const id = parsed.data;
  const [members, record, shares, trip, revisions, categories] = await Promise.all([
    householdMembers(client, home),
    client.from("expenses").select("id,description,category,total_paise,payer_id,purchased_on,split_method,receipt_path,created_by,revision")
      .eq("household_id", home).eq("id", id).maybeSingle(),
    client.from("expense_shares").select("member_id,basis,share_paise").eq("household_id", home).eq("expense_id", id),
    client.from("shopping_trips").select("id").eq("household_id", home).eq("expense_id", id).maybeSingle(),
    client.from("expense_revisions").select("revision,actor_id,created_at,snapshot").eq("household_id", home).eq("expense_id", id)
      .order("revision", { ascending: false }).limit(30),
    client.from("expense_categories").select("name,enabled").eq("household_id", home).order("name"),
  ]);
  if (record.error || shares.error || trip.error || revisions.error || categories.error) throw new Error("Could not load the expense.");
  const expense = record.data;
  if (!expense) notFound();
  const method = expense.split_method as SplitMethod;
  const receipt = expense.receipt_path
    ? await client.storage.from("expense-receipts").createSignedUrl(expense.receipt_path, 300, { download: true }) : null;
  const name = (member: string) => members.find((entry) => entry.id === member)?.name ?? "Former roommate";
  const canEdit = membership.role === "admin" || [expense.created_by, expense.payer_id].includes(userId);

  return (
    <>
      <Link className="text-link text-sm" href="/dashboard/expenses">Back to expenses</Link>
      <h1 className="mt-3 text-4xl font-bold tracking-tight">{expense.description}</h1>
      <p className="muted mt-2 mb-6">{expense.category} · Paid by {name(expense.payer_id)} · {expense.purchased_on}</p>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="grid gap-4">
          <section className="panel">
            <h2 className="section-title">{money(expense.total_paise)}</h2>
            <p className="muted mt-1 text-sm">{splitMethods[method]}</p>
            <ul className="my-3 divide-y divide-[var(--line)]">
              {shares.data.map((share) => <li key={share.member_id} className="flex justify-between gap-2 py-2 text-sm">
                <span>{name(share.member_id)}</span><span>{money(share.share_paise)}</span>
              </li>)}
            </ul>
            {receipt?.data && <a className="text-link block text-sm" href={receipt.data.signedUrl}>Download receipt</a>}
            {trip.data && <Link className="text-link mt-2 block text-sm" href={`/dashboard/groceries#trip-${trip.data.id}`}>See the shopping trip</Link>}
          </section>
          {revisions.data.length > 0 && <section className="panel">
            <h2 className="section-title mb-3">Revision history</h2>
            <ul className="divide-y divide-[var(--line)]">{revisions.data.map((revision) => (
              <li className="py-2 text-sm" key={revision.revision}>
                <p>Version {revision.revision} · {revision.snapshot.description} · {money(revision.snapshot.total_paise)}</p>
                <p className="muted">Revised by {name(revision.actor_id)}</p>
              </li>
            ))}</ul>
          </section>}
        </div>
        {canEdit && (
          <section className="panel">
            <h2 className="section-title mb-4">Edit expense</h2>
            <ActionForm key={expense.revision} action={saveExpense.bind(null, home, id, expense.revision)} label="Save changes">
              <ExpenseFields formId={id} members={members} viewer={userId} date={expense.purchased_on}
                expense={{ ...expense, split_method: method }}
                shares={Object.fromEntries(shares.data.map((share) => [share.member_id, share.basis]))} linkedTrip={Boolean(trip.data)}
                categories={categorySuggestions(categories.data)} />
            </ActionForm>
          </section>
        )}
      </div>
    </>
  );
}
