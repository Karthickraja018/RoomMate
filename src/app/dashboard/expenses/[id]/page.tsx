import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { ActionForm } from "@/components/action-form";
import { Modal } from "@/components/modal";
import { Avatar } from "@/components/avatar";
import { PageHead } from "@/components/page-head";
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
  const name = (member: string) => members.find((entry) => entry.id === member)?.name ?? "Former roommate";
  const canEdit = membership.role === "admin" || [expense.created_by, expense.payer_id].includes(userId);

  return (
    <>
      <PageHead title={expense.description} back={{ href: "/dashboard/expenses", label: "Expenses" }}
        sub={`${expense.category} · Paid by ${name(expense.payer_id)} · ${expense.purchased_on}`}>
        {canEdit && (
          <Modal label="Edit expense" title="Edit expense" kind="primary">
            <ActionForm key={expense.revision} action={saveExpense.bind(null, home, id, expense.revision)} label="Save changes">
              <ExpenseFields formId={id} members={members} viewer={userId} date={expense.purchased_on}
                expense={{ ...expense, split_method: method }}
                shares={Object.fromEntries(shares.data.map((share) => [share.member_id, share.basis]))} linkedTrip={Boolean(trip.data)}
                categories={categorySuggestions(categories.data)} />
            </ActionForm>
          </Modal>
        )}
      </PageHead>
      <div className="split split-even">
        <div className="stack">
          <section className="panel">
            <p className="page-title">{money(expense.total_paise)}</p>
            <p className="muted mt-1 text-sm">{splitMethods[method]}</p>
            <ul className="rows mt-2">
              {shares.data.map((share) => <li key={share.member_id} className="row-main">
                <Avatar name={name(share.member_id)} id={share.member_id} size={32} />
                <span className="grow">{name(share.member_id)}</span><span className="font-semibold">{money(share.share_paise)}</span>
              </li>)}
            </ul>
            <div className="mt-2 flex flex-wrap gap-x-4">
              {expense.receipt_path && <Suspense fallback={null}><ReceiptLink path={expense.receipt_path} /></Suspense>}
              {trip.data && <Link className="text-link text-sm" href={`/dashboard/groceries?state=purchased#trip-${trip.data.id}`}>See the shopping trip</Link>}
            </div>
          </section>
          {revisions.data.length > 0 && <section className="panel">
            <h2 className="section-title mb-2">Edit history</h2>
            <ul className="rows">{revisions.data.map((revision) => (
              <li key={revision.revision}>
                <p className="text-sm font-semibold">Version {revision.revision} · {revision.snapshot.description} · {money(revision.snapshot.total_paise)}</p>
                <p className="row-meta">Edited by {name(revision.actor_id)}</p>
              </li>
            ))}</ul>
          </section>}
        </div>
      </div>
    </>
  );
}

async function ReceiptLink({ path }: { path: string }) {
  const { client } = await requireIdentity();
  const { data } = await client.storage.from("expense-receipts").createSignedUrl(path, 300, { download: true });
  return data ? <a className="text-link text-sm" href={data.signedUrl}>Download receipt</a> : null;
}
