import { randomUUID } from "node:crypto";
import Link from "next/link";
import { Plus } from "lucide-react";
import { ActionForm } from "@/components/action-form";
import { Modal } from "@/components/modal";
import { PageHead } from "@/components/page-head";
import { SplitFields } from "@/components/split-fields";
import { requireIdentity } from "@/lib/auth";
import { householdMembers } from "@/lib/dashboard-data";
import { amountInput, money } from "@/lib/finance";
import { requireHouseholdFeature } from "@/lib/households";
import { claimShopping, recordTrip, removeItem, requestShopping, saveItem } from "./actions";
import { ItemFields, type GroceryItem } from "./item-fields";
import { ChecklistRow } from "./shopping-checklist";

export const metadata = { title: "Groceries" };

export default async function Groceries({ searchParams }: { searchParams: Promise<{ state?: string; add?: string }> }) {
  const { client, userId } = await requireIdentity();
  const membership = await requireHouseholdFeature("groceries");
  const home = membership.household_id;
  const showCosts = !membership.disabledFeatures.includes("expenses");
  const query = await searchParams;
  const view = query.state === "purchased" ? "purchased" : "pending";
  const [members, list, work, trips] = await Promise.all([
    householdMembers(client, home),
    client.from("grocery_items").select("id,name,category,quantity,unit,urgent,notes,estimate_paise,state,created_by,requested_for_task,picked_at,picked_quantity,picked_price_paise")
      .eq("household_id", home).eq("state", "pending").order("urgent", { ascending: false }).order("created_at", { ascending: false }).limit(100),
    client.rpc("current_grocery_work", { home }).maybeSingle(),
    view === "purchased" ? client.from("shopping_trips").select("id,task_id,expense_id,buyer_id,purchased_on,total_paise,shopping_trip_items(item_id,name,unit,actual_quantity,price_paise)")
      .eq("household_id", home).order("created_at", { ascending: false }).limit(30) : null,
  ]);
  if (list.error || work.error || trips?.error) throw new Error("Could not load groceries.");
  const items = list.data as GroceryItem[];
  const shopper = work.data as { task_id: string; requested_by: string; assignee: string | null; status: string; due_at: string; replacement: boolean } | null;
  const ownChore = shopper?.assignee === userId;
  const mealIds = [...new Set(items.flatMap((item) => item.requested_for_task ? [item.requested_for_task] : []))];
  const meals = mealIds.length ? await client.from("tasks").select("id,name").eq("household_id", home).in("id", mealIds) : null;
  const mealName = (task: string) => meals?.data?.find((meal) => meal.id === task)?.name;
  const ticked = items.filter((item) => item.picked_at);
  const spent = ticked.reduce((sum, item) => sum + (item.picked_price_paise ?? 0), 0);
  const canClaim = shopper?.status === "available" && shopper.requested_by !== userId && !shopper.replacement;
  const zone = membership.time_zone;
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: zone, dateStyle: "short" }).format(new Date());
  const format = new Intl.DateTimeFormat("en-IN", { timeZone: zone, dateStyle: "medium", timeStyle: "short" });
  const name = (person: string) => members.find((entry) => entry.id === person)?.name ?? "Former roommate";
  const tripId = randomUUID();

  const shopperLine = shopper
    ? shopper.assignee ? `${name(shopper.assignee)}${ownChore ? " (you)" : ""} is shopping · due ${format.format(new Date(shopper.due_at))}` : "Waiting for someone to take the shopping"
    : null;

  return (
    <>
      <PageHead title="Groceries" sub={view === "pending" ? (items.length ? `${items.length} on the list${items.some((item) => item.urgent) ? `, ${items.filter((item) => item.urgent).length} urgent` : ""}` : "The list is empty") : "Past shopping trips"}>
        {view === "pending" && (
          <Modal label="Add item" title="Add to the shopping list" kind="primary" icon={<Plus size={18} aria-hidden="true" />} defaultOpen={query.add === "1"}>
            <ActionForm action={saveItem.bind(null, home, null)} label="Add to list"><ItemFields focus showCosts={showCosts} /></ActionForm>
          </Modal>
        )}
      </PageHead>
      <nav aria-label="Grocery views" className="seg mb-4">
        <Link href="/dashboard/groceries" aria-current={view === "pending" ? "page" : undefined}>Shopping list</Link>
        <Link href="/dashboard/groceries?state=purchased" aria-current={view === "purchased" ? "page" : undefined}>Purchased</Link>
      </nav>
      <div className="split">
        <div className="stack">
          {view === "pending" ? <>
            <ul className="panel panel-flush rows">
              {!items.length && <li className="empty">Nothing on the shopping list yet. Add what you’re running out of.</li>}
              {items.map((item) => (
                <li id={`item-${item.id}`} className="scroll-mt-20" key={item.id}>
                  <div className="row-main">
                    <div className="grow">
                      {ownChore
                        ? <ChecklistRow key={`${item.id}-${showCosts}`} home={home} id={item.id} name={item.name} quantity={item.quantity} unit={item.unit} editable showCosts={showCosts}
                            picked={Boolean(item.picked_at)} pickedQuantity={item.picked_quantity ?? null} pricePaise={item.picked_price_paise ?? null} />
                        : <p className="row-title"><ChecklistRow home={home} id={item.id} name={item.name} quantity={item.quantity} unit={item.unit} editable={false} showCosts={showCosts}
                            picked={Boolean(item.picked_at)} pickedQuantity={null} pricePaise={null} /></p>}
                      {!ownChore && <p className="row-meta">{item.quantity} {item.unit} · {item.category}{showCosts && item.estimate_paise != null && ` · about ${money(item.estimate_paise)}`}</p>}
                      {item.requested_for_task && mealName(item.requested_for_task) && (
                        <p className="row-meta">For <Link className="text-link" href={`/dashboard/chores/${item.requested_for_task}`}>{mealName(item.requested_for_task)}</Link> · asked by {name(item.created_by ?? "")}</p>
                      )}
                      {item.notes && <p className="mt-1 text-sm">{item.notes}</p>}
                    </div>
                    {item.urgent && <span className="chip chip-bad">Urgent</span>}
                  </div>
                  <div className="mt-1">
                    <Modal label="Edit or remove" title={`Edit ${item.name}`} kind="link">
                      <div className="grid gap-4">
                        <ActionForm action={saveItem.bind(null, home, item.id)} label="Save changes"><ItemFields item={item} showCosts={showCosts} /></ActionForm>
                        <ActionForm action={removeItem.bind(null, home, item.id)} label="Remove from list" danger small>{null}</ActionForm>
                      </div>
                    </Modal>
                  </div>
                </li>
              ))}
            </ul>
          </> : trips && <>
            {!trips.data.length && <p className="panel muted text-sm">No purchases recorded yet.</p>}
            <ul className="panel panel-flush rows">{trips.data.map((trip) => (
              <li key={trip.id} id={`trip-${trip.id}`} className="scroll-mt-20">
                <div className="flex items-baseline justify-between gap-3">
                  <p className="row-title">{trip.purchased_on}</p>{showCosts && trip.expense_id && <p className="font-bold">{money(trip.total_paise)}</p>}
                </div>
                <p className="row-meta">Bought by {name(trip.buyer_id)}</p>
                <ul className="my-2 space-y-1 text-sm">
                  {trip.shopping_trip_items.map((line) => <li key={line.item_id} className="flex justify-between gap-3"><span>{line.name} · {line.actual_quantity} {line.unit}</span>{showCosts && trip.expense_id && <span className="muted">{money(line.price_paise)}</span>}</li>)}
                </ul>
                <div className="flex flex-wrap gap-x-4">
                  {showCosts && trip.expense_id && <Link className="text-link text-sm" href={`/dashboard/expenses/${trip.expense_id}`}>Expense and receipt</Link>}
                  <Link className="text-link text-sm" href={`/dashboard/chores/${trip.task_id}`}>Chore review</Link>
                </div>
              </li>
            ))}</ul>
          </>}
        </div>
        <section className={`panel ${shopper && !shopper.assignee ? "tone-warn panel-tint" : ""}`}>
          <h2 className="section-title mb-1">Who’s shopping</h2>
          {shopper ? (
            <>
              <p className="mb-3 text-sm">{shopperLine}</p>
              <Link className="text-link mb-3 inline-block text-sm" href={`/dashboard/chores/${shopper.task_id}`}>See the shopping chore</Link>
              {canClaim && <ActionForm action={claimShopping.bind(null, home, shopper.task_id)} label="I’ll do the shopping">{null}</ActionForm>}
              {ownChore && items.length === 0 && (
                <p className="muted text-sm">The list is empty, so there is nothing to buy. You can <Link className="text-link" href={`/dashboard/chores/${shopper.task_id}`}>mark the chore done</Link>.</p>
              )}
              {ownChore && items.length > 0 && (
                <div className="grid gap-3">
                  <p className="text-sm">{showCosts ? "Tick items as you buy them and note what each cost." : "Tick items as you buy them. Record the trip when you’re finished."}</p>
                  <p className="font-bold">{ticked.length} of {items.length} bought{showCosts && ` · ${money(spent)} spent`}</p>
                  {ticked.length > 0 ? (
                    <Modal label="Record shopping trip" title="Record what you bought" kind="primary">
                      <ActionForm action={recordTrip.bind(null, home, tripId, shopper.task_id)} label={showCosts ? "Save trip and split cost" : "Save trip and submit chore"}>
                        <fieldset className="fieldset">
                          <legend>{showCosts ? "Check quantities and costs" : "Check quantities"}</legend>
                          {ticked.map((item) => (
                            <div className="grid gap-1 border-b border-[var(--line)] py-2 last:border-0" key={item.id}>
                              <input type="hidden" name="item" value={item.id} />
                              <p className="font-semibold">{item.name}</p>
                              <div className={showCosts ? "form-grid" : undefined}>
                                <label className="field">Quantity ({item.unit})
                                  <input name={`quantity-${item.id}`} type="number" inputMode="decimal" min="0.001" step="0.001" required defaultValue={item.picked_quantity ?? item.quantity} />
                                </label>
                                {showCosts && <label className="field">Cost in ₹
                                  <input name={`price-${item.id}`} type="number" inputMode="decimal" min="0" step="0.01" required defaultValue={item.picked_price_paise != null ? amountInput(item.picked_price_paise) : undefined} />
                                </label>}
                              </div>
                            </div>
                          ))}
                        </fieldset>
                        <p className="hint">Items you haven’t ticked stay on the list for the next trip.</p>
                        <details className="more disclosure">
                          <summary>{showCosts ? "Date, split and receipt" : "Shopping date"}</summary>
                          <div className="more-body">
                            <label className="field">Shopping date<input name="date" type="date" required defaultValue={day} /></label>
                            {showCosts && <SplitFields members={members.filter((member) => member.active)} />}
                            {showCosts && <label className="field">Receipt<input name="receipt" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" /></label>}
                          </div>
                        </details>
                      </ActionForm>
                    </Modal>
                  ) : <p className="hint">Tick at least one item to record this trip.</p>}
                </div>
              )}
            </>
          ) : items.length > 0 ? (
            <>
              <p className="muted mb-3 text-sm">Nobody is on the shopping run yet. Pick a day and time, and a roommate can take it.</p>
              <Modal label="Ask for a shopper" title="Ask for a shopper" kind="primary">
                <ActionForm action={requestShopping.bind(null, home)} label="Post shopping chore">
                  <div className="grid grid-cols-2 gap-3">
                    <label className="field">Date<input name="date" type="date" required defaultValue={day} /></label>
                    <label className="field">Due by<input name="time" type="time" required defaultValue="19:00" /></label>
                  </div>
                  <p className="hint">Times use {zone}. A roommate can then take the shopping run.</p>
                </ActionForm>
              </Modal>
            </>
          ) : <p className="muted text-sm">Add an item to ask for a shopper.</p>}
        </section>
      </div>
    </>
  );
}
