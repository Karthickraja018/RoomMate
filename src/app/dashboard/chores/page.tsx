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

export const metadata = { title: "Chores" };

export default async function Chores({ searchParams }: { searchParams: Promise<{ status?: string; date?: string; scope?: string; add?: string }> }) {
  const { client, userId } = await requireIdentity();
  const membership = await getMembership();
  if (!membership) redirect("/dashboard");
  const id = membership.household_id;
  const admin = membership.role === "admin";
  const filters = await searchParams;
  const status = filters.status && Object.hasOwn(statuses, filters.status) ? filters.status : undefined;
  const date = z.iso.date().safeParse(filters.date).data;
  const scope = date ? "day" : filters.scope === "mine" || filters.scope === "all" ? filters.scope : "today";
  const zone = membership.time_zone;
  const fmt = zoneFormats(zone);
  let taskQuery = client.from("tasks")
    .select("id, name, description, category, priority, effort_points, scheduled_on, due_at, status, assigned_to, recurrence")
    .eq("household_id", id);
  const now = new Date();
  if (status === "overdue") taskQuery = taskQuery.lt("due_at", now.toISOString()).not("status", "in", "(submitted,approved,cancelled)");
  else if (status) taskQuery = taskQuery.eq("status", status);
  if (scope === "day") taskQuery = taskQuery.eq("scheduled_on", date!);
  if (scope === "today") taskQuery = taskQuery.eq("scheduled_on", fmt.today);
  if (scope === "mine") taskQuery = taskQuery.eq("assigned_to", userId).not("status", "in", "(approved,cancelled)");
  const ordered = scope === "today" || scope === "mine"
    ? taskQuery.order("due_at")
    : taskQuery.order("scheduled_on", { ascending: false }).order("due_at");
  const [tasks, templates, roommates, rotation] = await Promise.all([
    ordered.limit(50),
    client.from("task_templates").select("id, name, description, category, priority, effort_points, evidence_required, recurrence, weekday, due_time, starts_on, active")
      .eq("household_id", id).order("name"),
    client.rpc("household_availability", { target_household: id }),
    client.from("task_template_rotation").select("template_id, position, member_id").eq("household_id", id).order("position"),
  ]);
  if (tasks.error || templates.error || roommates.error || rotation.error) throw new Error("Could not load chores.");
  const needingCover = tasks.data.filter((task) => task.status === "available" || task.status === "escalated");
  const offers = new Map<string, ReplacementOffer>();
  const history = new Map<string, AssignmentEvent[]>();
  const [offerResult, historyResult] = await Promise.all([
    needingCover.length > 0 ? client.from("chore_replacements")
      .select("id, task_id, status, expires_at, previous_assignee").eq("household_id", id)
      .in("task_id", needingCover.map((task) => task.id)).in("status", ["open", "escalated"]) : null,
    tasks.data.length > 0 ? client.from("chore_assignments")
      .select("id, task_id, assignee_id, method, assigned_at").eq("household_id", id)
      .in("task_id", tasks.data.map((task) => task.id)).order("id", { ascending: false }).limit(250) : null,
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
  const tabs = [
    { key: "today", label: "Today", href: "/dashboard/chores" },
    { key: "mine", label: "Mine", href: "/dashboard/chores?scope=mine" },
    { key: "all", label: "All", href: "/dashboard/chores?scope=all" },
  ];
  const empty = scope === "today" ? "No chores today. Add one, or look at All to see what’s coming."
    : scope === "mine" ? "Nothing open on your plate." : "No chores match this view.";

  return (
    <>
      <PageHead title="Chores" sub={scope === "day" ? `Showing ${date}` : `Deadlines use ${zone}.`}>
        <Modal label="Add chore" title="Add a chore" kind="primary" icon={<Plus size={18} aria-hidden="true" />} defaultOpen={filters.add === "1"}>
          <ActionForm action={createChore.bind(null, id)} label="Add chore"><ChoreFields today={today} roommates={admin ? people : undefined} /></ActionForm>
        </Modal>
      </PageHead>
      <nav aria-label="Chore views" className="seg mb-4">
        {tabs.map((tab) => <Link key={tab.key} href={tab.href} aria-current={scope === tab.key ? "page" : undefined}>{tab.label}</Link>)}
      </nav>
      <div className="split">
        <div className="stack">
          <details className="disclosure disclosure-quiet">
            <summary className="gap-2">{status || date ? `Filtered${status ? ` · ${statuses[status as keyof typeof statuses]}` : ""}` : "Filter by status or date"}</summary>
            <form method="get" className="form-grid disclosure-body">
              <label className="field">Date<input name="date" type="date" defaultValue={date} /></label>
              <label className="field">Status
                <select name="status" defaultValue={status}>
                  <option value="">All statuses</option>
                  {Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
              <div className="flex gap-2 sm:col-span-2">
                <button className="button button-secondary button-small">Apply filter</button>
                {(status || date) && <Link className="button button-secondary button-small" href="/dashboard/chores">Clear</Link>}
              </div>
            </form>
          </details>
          <ul className="panel panel-flush rows">
            {tasks.data.length === 0 && <li className="empty">{empty}</li>}
            {tasks.data.map((task) => {
              const owner = roster.find((person) => person.member_id === task.assigned_to);
              const late = Date.parse(task.due_at) < now.getTime() && !finishedStatuses.includes(task.status) && task.status !== "overdue";
              const open = !finishedStatuses.includes(task.status);
              return (
                <li id={`chore-${task.id}`} className="scroll-mt-20" key={task.id}>
                  <Link className="row-main -m-1 rounded-lg p-1 hover:bg-[#f6f8f5]" href={`/dashboard/chores/${task.id}`}>
                    {owner ? <Avatar name={owner.display_name} id={owner.member_id} size={38} />
                      : <span className="avatar" style={{ width: 38, height: 38, border: "1.5px dashed var(--line-strong)" }} aria-hidden="true"><Plus size={16} /></span>}
                    <span className="grow">
                      <span className="row-title block">{task.name}</span>
                      <span className="row-meta block">
                        {owner ? `${owner.display_name}${owner.member_id === userId ? " (you)" : ""}` : "Nobody yet"} · Due {fmt.when(task.due_at)}
                      </span>
                    </span>
                    <span className="grid justify-items-end gap-1"><StatusChip status={task.status} late={late} /><Tally count={task.effort_points} /></span>
                  </Link>
                  <div className="mt-1 ml-[3.1rem]">
                    <p className="row-meta">{task.category}{task.priority === "high" ? " · High priority" : task.priority === "low" ? " · Low priority" : ""}</p>
                    {task.description && <p className="mt-1 text-sm">{task.description}</p>}
                    <AssignmentControls
                      householdId={id}
                      choreId={task.id}
                      assigneeId={task.assigned_to}
                      roster={roster}
                      viewerId={userId}
                      administrator={admin && open}
                      offer={offers.get(task.id)}
                      history={history.get(task.id) ?? []}
                      deadline={deadline}
                      checkedAt={now.getTime()}
                    />
                    {admin && open && (
                      <details className="disclosure disclosure-quiet">
                        <summary>Cancel this chore</summary>
                        <div className="disclosure-body"><ActionForm action={cancelChore.bind(null, id, task.id)} label="Confirm cancellation" danger small>{null}</ActionForm></div>
                      </details>
                    )}
                    {admin && task.recurrence === "ad_hoc" && task.status !== "approved" && (
                      <details className="disclosure disclosure-quiet">
                        <summary>Delete this chore</summary>
                        <div className="disclosure-body">
                          <p className="hint mb-2">Created by mistake? This removes it for everyone, along with its assignment and any notifications. It can’t be undone.</p>
                          <ActionForm action={deleteChore.bind(null, id, task.id)} label="Delete chore" danger small>{null}</ActionForm>
                        </div>
                      </details>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          {tasks.data.length === 50 && <p className="muted text-sm">Showing the latest 50 results. Filter by date to see earlier chores.</p>}
        </div>
        <section className="panel">
          <div className="section-head">
            <h2 className="section-title">Recurring chores</h2>
            {admin && (
              <div className="flex gap-2">
              <Modal label="Grocery buyer" title="Set the daily grocery buyer" small kind="secondary" icon={<ShoppingBasket size={16} aria-hidden="true" />}>
                <ActionForm action={saveTemplate.bind(null, id, null)} label="Save grocery buyer">
                  <p className="hint">Whoever is on turn gets the shopping list as a notification when a cook adds groceries, and can tick items off and add the trip to expenses. Pick one roommate to always buy, or several to take turns.</p>
                  <ChoreFields today={today} recurring roommates={people} template={{
                    name: "Buy groceries", description: "Check the shared grocery list, tick items as you buy them, then add the trip to expenses.",
                    category: "Groceries", priority: "normal", effort_points: 2, evidence_required: false, recurrence: "daily",
                    weekday: null, due_time: "19:00", starts_on: today, active: true,
                  }} />
                </ActionForm>
              </Modal>
              <Modal label="Add" title="Add a recurring chore" small icon={<Plus size={16} aria-hidden="true" />}>
                <ActionForm action={saveTemplate.bind(null, id, null)} label="Add recurring chore">
                  <ChoreFields today={today} recurring roommates={people} />
                </ActionForm>
              </Modal>
              </div>
            )}
          </div>
          <p className="muted mb-2 text-sm">Repeat on a schedule. {admin ? "Set the order roommates take turns, or leave it automatic." : "Each turn goes to the next roommate."}</p>
          {templates.data.length === 0 && <p className="muted py-2 text-sm">No recurring chores yet.</p>}
          <ul className="rows">
            {templates.data.map((template) => (
              <li key={template.id} className="row-main">
                <span className="grow">
                  <span className="row-title block">{template.name}</span>
                  <span className="row-meta block">{template.active ? (template.recurrence === "daily" ? "Every day" : "Every week") : "Paused"} · due {template.due_time.slice(0, 5)} · {template.category}</span>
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
        </section>
      </div>
    </>
  );
}
