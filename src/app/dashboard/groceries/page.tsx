import { randomUUID } from "node:crypto";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { SplitFields } from "@/components/split-fields";
import { requireIdentity } from "@/lib/auth";
import { householdMembers } from "@/lib/dashboard-data";
import { money } from "@/lib/finance";
import { getMembership } from "@/lib/households";
import { claimShopping, recordTrip, removeItem, requestShopping, saveItem } from "./actions";
import { ItemFields, type GroceryItem } from "./item-fields";

export const metadata = { title: "Groceries" };

export default async function Groceries({ searchParams }: { searchParams: Promise<{ state?: string }> }) {
  const { client, userId } = await requireIdentity();
  const membership = await getMembership();
  if (!membership) redirect("/dashboard");
  const home = membership.household_id;
  const view = (await searchParams).state === "purchased" ? "purchased" : "pending";
  const [household, members, list, work, trips] = await Promise.all([
    client.from("households").select("time_zone").eq("id", home).single(),
    householdMembers(client, home),
    client.from("grocery_items").select("id,name,category,quantity,unit,urgent,notes,estimate_paise,state")
      .eq("household_id", home).eq("state", "pending").order("urgent", { ascending: false }).order("created_at", { ascending: false }).limit(100),
    client.rpc("current_grocery_work", { home }).maybeSingle(),
    client.from("shopping_trips").select("id,task_id,expense_id,buyer_id,purchased_on,total_paise,shopping_trip_items(item_id,name,unit,actual_quantity,price_paise)")
      .eq("household_id", home).order("created_at", { ascending: false }).limit(30),
  ]);
  if (household.error || list.error || work.error || trips.error) throw new Error("Could not load groceries.");
  const items = list.data as GroceryItem[];
  const shopper = work.data as { task_id: string; requested_by: string; assignee: string | null; status: string; due_at: string; replacement: boolean } | null;
  const ownChore = shopper?.assignee === userId;
  const canClaim = shopper?.status === "available" && shopper.requested_by !== userId && !shopper.replacement;
  const zone = household.data.time_zone;
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: zone, dateStyle: "short" }).format(new Date());
  const format = new Intl.DateTimeFormat("en-IN", { timeZone: zone, dateStyle: "medium", timeStyle: "short" });
  const name = (person: string) => members.find((entry) => entry.id === person)?.name ?? "Former roommate";
  const tripId = randomUUID();

  return (
    <>
      <h1 className="mb-4 text-4xl font-bold tracking-tight">Groceries</h1>
      <nav aria-label="Grocery views" className="mb-5 flex gap-4 text-sm">
        <Link className={view === "pending" ? "font-bold" : "text-link"} href="/dashboard/groceries" aria-current={view === "pending" ? "page" : undefined}>Shopping list</Link>
        <Link className={view === "purchased" ? "font-bold" : "text-link"} href="/dashboard/groceries?state=purchased" aria-current={view === "purchased" ? "page" : undefined}>Purchased</Link>
      </nav>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {view === "pending" ? <section className="panel">
          <h2 className="section-title mb-3">Pending items</h2>
          {!items.length && <p className="muted text-sm">Nothing on the shopping list yet.</p>}
          <ul className="divide-y divide-[var(--line)]">
            {items.map((item) => (
              <li className="py-3" id={`item-${item.id}`} key={item.id}>
                <h3 className="font-semibold">{item.name}{item.urgent ? " · Urgent" : ""}</h3>
                <p className="muted text-sm">{item.quantity} {item.unit} · {item.category}{item.estimate_paise != null && ` · est. ${money(item.estimate_paise)}`}</p>
                {item.notes && <p className="text-sm">{item.notes}</p>}
                <details className="mt-2">
                  <summary className="text-link cursor-pointer text-sm">Edit item</summary>
                  <div className="mt-3 grid gap-3">
                    <ActionForm action={saveItem.bind(null, home, item.id)} label="Save item" secondary><ItemFields item={item} /></ActionForm>
                    <ActionForm action={removeItem.bind(null, home, item.id)} label="Remove item" secondary>{null}</ActionForm>
                  </div>
                </details>
              </li>
            ))}
          </ul>
        </section> : <section className="panel">
          <h2 className="section-title mb-3">Shopping trips</h2>
          {!trips.data.length && <p className="muted text-sm">No purchases recorded yet.</p>}
          <ul className="divide-y divide-[var(--line)]">{trips.data.map((trip) => (
            <li key={trip.id} id={`trip-${trip.id}`} className="scroll-mt-4 py-3">
              <h3 className="font-semibold">{trip.purchased_on} · {name(trip.buyer_id)} · {money(trip.total_paise)}</h3>
              <ul className="my-2 space-y-1 text-sm">
                {trip.shopping_trip_items.map((line) => <li key={line.item_id}>{line.name} · {line.actual_quantity} {line.unit} · {money(line.price_paise)}</li>)}
              </ul>
              <Link className="text-link text-sm" href={`/dashboard/expenses/${trip.expense_id}`}>Expense and receipt</Link>
              <Link className="text-link ml-3 text-sm" href={`/dashboard/chores/${trip.task_id}`}>Chore review</Link>
            </li>
          ))}</ul>
        </section>}
        <div className="grid gap-4">
          <section className="panel">
            <h2 className="section-title mb-3">Shopping responsibility</h2>
            {shopper ? (
              <>
                <p className="mb-2 text-sm">{shopper.assignee ? `${name(shopper.assignee)} is shopping` : "Waiting for a shopper"} · due {format.format(new Date(shopper.due_at))}</p>
                <Link className="text-link mb-3 inline-block text-sm" href={`/dashboard/chores/${shopper.task_id}`}>See shopping chore</Link>
                {canClaim && <ActionForm action={claimShopping.bind(null, home, shopper.task_id)} label="Take the shopping chore">{null}</ActionForm>}
                {ownChore && items.length > 0 && (
                  <details className="mt-2">
                    <summary className="text-link cursor-pointer text-sm">Record purchases</summary>
                    <div className="mt-3">
                      <ActionForm action={recordTrip.bind(null, home, tripId, shopper.task_id)} label="Save trip and submit chore">
                        <label className="field">Shopping date<input name="date" type="date" required defaultValue={day} /></label>
                        <fieldset className="rounded-lg border border-[var(--line)] px-3 pb-3">
                          <legend className="px-1 text-sm font-semibold">Purchased items and actual costs</legend>
                          {items.map((item) => (
                            <div className="grid gap-2 border-b border-[var(--line)] py-2 last:border-0" key={item.id}>
                              <label className="flex items-center gap-2 text-sm"><input name="item" type="checkbox" value={item.id} /> {item.name}</label>
                              <div className="grid gap-2 sm:grid-cols-2">
                                <label className="field">Quantity ({item.unit}) <span className="sr-only">for {item.name}</span>
                                  <input name={`quantity-${item.id}`} type="number" min="0.001" step="0.001" defaultValue={item.quantity} />
                                </label>
                                <label className="field">Total cost in ₹ <span className="sr-only">for {item.name}</span>
                                  <input name={`price-${item.id}`} type="number" min="0" step="0.01" />
                                </label>
                              </div>
                            </div>
                          ))}
                        </fieldset>
                        <SplitFields members={members.filter((member) => member.active)} />
                        <label className="field">Receipt (optional)<input name="receipt" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" /></label>
                      </ActionForm>
                    </div>
                  </details>
                )}
              </>
            ) : items.length > 0 ? (
              <ActionForm action={requestShopping.bind(null, home)} label="Request a shopper" secondary>
                <p className="muted text-sm">Times use {zone}.</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="field">Shopping date<input name="date" type="date" required defaultValue={day} /></label>
                  <label className="field">Due time<input name="time" type="time" required defaultValue="19:00" /></label>
                </div>
              </ActionForm>
            ) : <p className="muted text-sm">Add an item to request a shopper.</p>}
          </section>
          <section className="panel">
            <h2 className="section-title mb-3">Add a grocery item</h2>
            <ActionForm action={saveItem.bind(null, home, null)} label="Add item"><ItemFields /></ActionForm>
          </section>
        </div>
      </div>
    </>
  );
}
