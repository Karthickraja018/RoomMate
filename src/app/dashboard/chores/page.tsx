import { Plus, ShoppingBasket } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ActionForm } from "@/components/action-form";
import { Modal } from "@/components/modal";
import { Avatar } from "@/components/avatar";
import { PageHead } from "@/components/page-head";
import { StatusChip } from "@/components/status-chip";
import { Tally } from "@/components/tally";
import { requireIdentity } from "@/lib/auth";
import type { RoommateAvailability } from "@/lib/availability";
import { choreStatuses as statuses, finishedStatuses } from "@/lib/chore-status";
import { zoneFormats } from "@/lib/format";
import { getMembership } from "@/lib/households";
import { cancelChore, createChore, deleteChore, deleteTemplate, saveTemplate } from "./actions";
import { AssignmentControls, type AssignmentEvent, type ReplacementOffer } from "./assignment-controls";
import { ChoreFields } from "./chore-fields";

const dayNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
function dayLabel(days: number[] | null) {
  if (!days || days.length === 7) return "Every day";
  return [...days].sort().map((day) => dayNames[day - 1]).join(", ");
}

export const metadata = { title: "Chores" };

export default async function Chores({ searchParams }: { searchParams: Promise<{ status?: string; date?: string; scope?: string; add?: string }> }) {
  const { client, userId } = await requireIdentity();
  const membership = await getMembership();
  if (!membership) redirect("/dashboard");
  const id = membership.household_id;
  const admin = membership.adminView;
  const groceriesEnabled = !membership.disabledFeatures.includes("groceries");
  const expensesEnabled = !membership.disabledFeatures.includes("expenses");
  const contributionsEnabled = !membership.disabledFeatures.includes("contributions");
  const filters = await searchParams;
  const status = filters.status && Object.hasOwn(statuses, filters.status) ? filters.status : undefined;
  const date = z.iso.date().safeParse(filters.date).data;
  const scope = filters.scope === "mine" || filters.scope === "all" ? filters.scope : "today";
  const zone = membership.time_zone;
  const fmt = zoneFormats(zone);
  let taskQuery = client.from("tasks")
    .select("id, name, category, priority, effort_points, scheduled_on, due_at, status, assigned_to, recurrence")
    .eq("household_id", id);
  const now = new Date();
  if (status === "overdue") taskQuery = taskQuery.lt("due_at", now.toISOString()).not("status", "in", "(submitted,approved,cancelled)");
  else if (status) taskQuery = taskQuery.eq("status", status);
  if (date || scope === "today") taskQuery = taskQuery.eq("scheduled_on", date ?? fmt.today);
  if (scope === "mine") {
    taskQuery = taskQuery.eq("assigned_to", userId);
    if (!status) taskQuery = taskQuery.not("status", "in", "(approved,cancelled)");
  }
  const ordered = scope === "today" || scope === "mine"
    ? taskQuery.order("due_at")
    : taskQuery.order("scheduled_on", { ascending: false }).order("due_at");
  const [tasks, templates, roommates, rotation] = await Promise.all([
    ordered.limit(51),
    !admin ? { data: [], error: null } : client.from("task_templates").select("id, name, description, category, priority, effort_points, evidence_required, recurrence, weekday, days, due_time, starts_on, active")
      .eq("household_id", id).order("name"),
    client.rpc("household_availability", { target_household: id }),
    !admin ? { data: [], error: null } : client.from("task_template_rotation").select("template_id, position, member_id").eq("household_id", id).order("position"),
  ]);
  if (tasks.error || templates.error || roommates.error || rotation.error) throw new Error("Could not load chores.");
  const visibleTasks = tasks.data.slice(0, 50);
  const needingCover = visibleTasks.filter((task) => task.status === "available" || task.status === "escalated");
  const offers = new Map<string, ReplacementOffer>();
  const history = new Map<string, AssignmentEvent[]>();
  const [offerResult, historyResult] = await Promise.all([
    needingCover.length > 0 ? client.from("chore_replacements")
      .select("id, task_id, status, expires_at, previous_assignee").eq("household_id", id)
      .in("task_id", needingCover.map((task) => task.id)).in("status", ["open", "escalated"]) : null,
    visibleTasks.length > 0 ? client.from("chore_assignments")
      .select("id, task_id, assignee_id, method, assigned_at").eq("household_id", id)
      .in("task_id", visibleTasks.map((task) => task.id)).order("id", { ascending: false }).limit(250) : null,
  ]);
  if (offerResult?.error || historyResult?.error) throw new Error("Could not load chore assignments.");
  offerResult?.data?.forEach((offer) => offers.set(offer.task_id, offer));
  for (const entry of historyResult?.data ?? []) {
    const events = history.get(entry.task_id) ?? [];
    if (events.length < 6) events.push(entry);
    history.set(entry.task_id, events);
  }
  const roster = roommates.data as RoommateAvailability[];
  const people = roster.map((person) => ({ id: person.member_id, name: person.display_name }));
  const orders = new Map<string, string[]>();
  for (const row of rotation.data) orders.set(row.template_id, [...(orders.get(row.template_id) ?? []), row.member_id]);
  const firstName = (member: string) => people.find((person) => person.id === member)?.name.split(" ")[0] ?? "Roommate";
  const deadline = fmt.long;
  const today = fmt.today;
  const tabs = [{ key: "today", label: "Today" }, { key: "mine", label: "Mine" }, { key: "all", label: "All" }];
  function choreListHref(nextScope: string, keepFilters = true) {
    const query = new URLSearchParams();
    if (nextScope !== "today") query.set("scope", nextScope);
    if (keepFilters && status) query.set("status", status);
    if (keepFilters && date) query.set("date", date);
    return `/dashboard/chores${query.size ? `?${query}` : ""}`;
  }
  const empty = date || status ? "No chores match these filters." : scope === "today" ? "Nothing scheduled today."
    : scope === "mine" ? "You’re caught up on your chores." : "No chores yet.";

  return (
    <>
      <PageHead title="Chores" sub={date ? `Showing ${date}` : `Deadlines use ${zone}.`}>
        <Modal label="Add chore" title="Add a chore" kind="primary" icon={<Plus size={18} aria-hidden="true" />} defaultOpen={filters.add === "1"}>
          <ActionForm action={createChore.bind(null, id)} label="Add chore"><ChoreFields today={today} roommates={admin ? people : undefined} /></ActionForm>
        </Modal>
      </PageHead>
      <nav aria-label="Chore views" className="seg mb-4">
        {tabs.map((tab) => <Link key={tab.key} href={choreListHref(tab.key)} aria-current={scope === tab.key ? "page" : undefined}>{tab.label}</Link>)}
      </nav>
      <div className="split">
        <div className="stack">
          <details key={`${scope}:${status ?? ""}:${date ?? ""}`} className="panel disclosure disclosure-quiet">
            <summary className="gap-2">Filter by status or date</summary>
            <form method="get" className="form-grid disclosure-body">
              {scope !== "today" && <input type="hidden" name="scope" value={scope} />}
              <label className="field">Date<input name="date" type="date" defaultValue={date} /></label>
              <label className="field">Status
                <select name="status" defaultValue={status}>
                  <option value="">All statuses</option>
                  {Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
              <div className="sm:col-span-2"><button className="button button-secondary button-small">Apply filter</button></div>
            </form>
          </details>
          {(status || date) && <div className="flex flex-wrap items-center gap-2 text-sm" role="group" aria-label="Applied filters">
            {status && <span className="chip">{statuses[status as keyof typeof statuses]}</span>}
            {date && <span className="chip">{date}</span>}
            <Link className="text-link" href={choreListHref(scope, false)}>Clear filters</Link>
          </div>}
          <ul className="panel panel-flush rows">
            {visibleTasks.length === 0 && <li className="empty">{empty} {scope !== "all" && !date && !status && <Link className="text-link" href={choreListHref("all")}>See the full schedule</Link>}</li>}
            {visibleTasks.map((task) => {
              const owner = roster.find((person) => person.member_id === task.assigned_to);
              const late = Date.parse(task.due_at) < now.getTime() && !finishedStatuses.includes(task.status) && task.status !== "overdue";
              const open = !finishedStatuses.includes(task.status);
              const offer = offers.get(task.id);
              const assignments = history.get(task.id) ?? [];
              const deletable = task.recurrence === "ad_hoc" && task.status !== "approved";
              return (
                <li id={`chore-${task.id}`} className="scroll-mt-20" key={task.id}>
                  <Link className="row-main chore-row" href={`/dashboard/chores/${task.id}`}>
                    {owner ? <Avatar name={owner.display_name} id={owner.member_id} size={38} />
                      : <span className="avatar" style={{ width: 38, height: 38, border: "1.5px dashed var(--line-strong)" }} aria-hidden="true"><Plus size={16} /></span>}
                    <span className="grow">
                      <span className="row-title block">{task.name}</span>
                      <span className="row-meta block">
                        {owner ? `${owner.display_name}${owner.member_id === userId ? " (you)" : ""}` : "Nobody yet"} · Due {fmt.when(task.due_at)}
                      </span>
                      <span className="row-meta block">{task.category}{task.priority === "high" ? " · High priority" : task.priority === "low" ? " · Low priority" : ""}</span>
                    </span>
                    <span className="chore-row-status"><StatusChip status={task.status} late={late} />{contributionsEnabled && <Tally count={task.effort_points} />}</span>
                  </Link>
                  {(offer || assignments.length > 0 || (admin && (open || deletable))) && <div className="mt-1 ml-[3.1rem]">
                    <AssignmentControls
                      householdId={id}
                      choreId={task.id}
                      assigneeId={task.assigned_to}
                      roster={roster}
                      viewerId={userId}
                      administrator={admin && open}
                      offer={offer}
                      history={assignments}
                      deadline={deadline}
                      checkedAt={now.getTime()}
                    />
                    {admin && (open || deletable) && (
                      <details className="disclosure disclosure-quiet">
                        <summary>Manage chore</summary>
                        <div className="disclosure-body stack">
                          {open && <ActionForm action={cancelChore.bind(null, id, task.id)} label="Cancel chore" secondary small>{null}</ActionForm>}
                          {deletable && (
                            <ActionForm action={deleteChore.bind(null, id, task.id)} label="Delete chore" danger small>
                              <p className="hint">Deleting removes the chore, assignment, and notifications for everyone.</p>
                            </ActionForm>
                          )}
                        </div>
                      </details>
                    )}
                  </div>}
                </li>
              );
            })}
          </ul>
          {tasks.data.length > 50 && <p className="muted text-sm">Showing 50 chores. Use the filters to narrow the list.</p>}
        </div>
        {admin && <section className="panel">
          <div className="section-head flex-wrap">
            <h2 className="section-title">Recurring chores</h2>
            {(
              <div className="flex flex-wrap gap-2">
              {groceriesEnabled && <Modal label="Grocery buyer" title="Set the daily grocery buyer" small kind="secondary" icon={<ShoppingBasket size={16} aria-hidden="true" />}>
                <ActionForm action={saveTemplate.bind(null, id, null)} label="Save grocery buyer">
                  <p className="hint">Whoever is on turn gets the shopping list. Pick one shopper or share the turn among roommates.</p>
                  <ChoreFields today={today} recurring roommates={people} template={{
                    name: "Buy groceries", description: expensesEnabled ? "Check the shopping list, then record the trip and split the cost." : "Check the shopping list and record what you bought.",
                    category: "Groceries", priority: "normal", effort_points: 2, evidence_required: false, recurrence: "daily",
                    weekday: null, due_time: "19:00", starts_on: today, active: true,
                  }} />
                </ActionForm>
              </Modal>}
              <Modal label="Add" title="Add a recurring chore" small icon={<Plus size={16} aria-hidden="true" />}>
                <ActionForm action={saveTemplate.bind(null, id, null)} label="Add recurring chore">
                  <ChoreFields today={today} recurring roommates={people} />
                </ActionForm>
              </Modal>
              </div>
            )}
          </div>
          <p className="muted mb-2 text-sm">Repeat on a schedule. Set the days and the order roommates take turns, or leave the order automatic.</p>
          {templates.data.length === 0 && <p className="muted py-2 text-sm">No recurring chores yet.</p>}
          <ul className="rows">
            {templates.data.map((template) => (
              <li key={template.id} className="row-main">
                <span className="grow">
                  <span className="row-title block">{template.name}</span>
                  <span className="row-meta block">{template.active ? (template.recurrence === "daily" ? dayLabel(template.days) : "Every week") : "Paused"} · due {template.due_time.slice(0, 5)} · {template.category}</span>
                  <span className="row-meta block">{orders.get(template.id)?.length
                    ? `${template.category === "Groceries" ? "Buyers" : "Order"}: ${orders.get(template.id)!.map(firstName).join(" → ")}`
                    : "Turns shared out automatically"}</span>
                </span>
                {admin && (
                  <Modal label="Edit" title="Edit recurring chore" kind="link">
                    <div className="grid gap-4">
                      <ActionForm action={saveTemplate.bind(null, id, template.id)} label="Save changes">
                        <ChoreFields today={today} recurring template={template} roommates={people} order={orders.get(template.id)} />
                      </ActionForm>
                      <details className="disclosure disclosure-quiet">
                        <summary>Delete this recurring chore</summary>
                        <div className="disclosure-body">
                          <p className="hint mb-2">Created by mistake? This removes it and every chore it already created. If any of them were completed, pause it instead.</p>
                          <ActionForm action={deleteTemplate.bind(null, id, template.id)} label="Delete recurring chore" danger small>{null}</ActionForm>
                        </div>
                      </details>
                    </div>
                  </Modal>
                )}
              </li>
            ))}
          </ul>
        </section>}
      </div>
    </>
  );
}
