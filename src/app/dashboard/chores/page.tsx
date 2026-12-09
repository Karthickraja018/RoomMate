import { CalendarDays, ListChecks } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ActionForm } from "@/components/action-form";
import { requireIdentity } from "@/lib/auth";
import type { RoommateAvailability } from "@/lib/availability";
import { getMembership } from "@/lib/households";
import { cancelChore, createChore, saveTemplate } from "./actions";
import { AssignmentControls, type AssignmentEvent, type ReplacementOffer } from "./assignment-controls";
import { ChoreFields } from "./chore-fields";

export const metadata = { title: "Chores" };

const statuses = {
  scheduled: "Scheduled", available: "Available for acceptance", assigned: "Assigned", accepted: "Accepted",
  in_progress: "In progress", submitted: "Submitted for verification", approved: "Approved", rejected: "Rejected",
  overdue: "Overdue", reassigned: "Reassigned", escalated: "Escalated", cancelled: "Cancelled",
};

export default async function Chores({ searchParams }: { searchParams: Promise<{ status?: string; date?: string }> }) {
  const { client, userId } = await requireIdentity();
  const membership = await getMembership();
  if (!membership) redirect("/dashboard");
  const id = membership.household_id;
  const admin = membership.role === "admin";
  const filters = await searchParams;
  const status = filters.status && Object.hasOwn(statuses, filters.status) ? filters.status : undefined;
  const date = z.iso.date().safeParse(filters.date).data;
  let taskQuery = client.from("tasks")
    .select("id, name, description, category, priority, effort_points, scheduled_on, due_at, status, assigned_to")
    .eq("household_id", id);
  const now = new Date();
  if (status === "overdue") taskQuery = taskQuery.lt("due_at", now.toISOString()).not("status", "in", "(submitted,approved,cancelled)");
  else if (status) taskQuery = taskQuery.eq("status", status);
  if (date) taskQuery = taskQuery.eq("scheduled_on", date);
  const [household, tasks, templates, roommates] = await Promise.all([
    client.from("households").select("time_zone").eq("id", id).single(),
    taskQuery.order("scheduled_on", { ascending: false }).order("due_at").limit(50),
    client.from("task_templates").select("id, name, description, category, priority, effort_points, evidence_required, recurrence, weekday, due_time, starts_on, active")
      .eq("household_id", id).order("name"),
    client.rpc("household_availability", { target_household: id }),
  ]);
  if (household.error || tasks.error || templates.error || roommates.error) throw new Error("Could not load chores.");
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
  const zone = household.data.time_zone;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone, dateStyle: "short" }).format(new Date());
  const deadline = new Intl.DateTimeFormat("en-IN", { timeZone: zone, dateStyle: "medium", timeStyle: "short" });

  return (
    <>
      <h1 className="text-4xl font-bold tracking-tight">Chores</h1>
      <p className="muted mt-2 mb-6 text-sm">Deadlines use {zone}.</p>
      <div className="grid items-start gap-4 lg:grid-cols-[1.2fr_1fr]">
        <section className="panel">
          <ListChecks className="mb-2 text-[var(--accent)]" size={21} aria-hidden="true" />
          <h2 className="section-title mb-4">Household chores</h2>
          <form method="get" className="mb-3 flex flex-wrap items-end gap-3">
            <label className="field">Date<input name="date" type="date" defaultValue={date} /></label>
            <label className="field">Status
              <select name="status" defaultValue={status}>
                <option value="">All statuses</option>
                {Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <button className="button button-secondary">Filter</button>
          </form>
          {tasks.data.length === 0 && <p className="muted py-4 text-sm">No chores match this view.</p>}
          <ul className="divide-y divide-[var(--line)]">
            {tasks.data.map((task) => (
              <li id={`chore-${task.id}`} className="scroll-mt-4 py-4" key={task.id}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="font-bold"><Link className="hover:underline" href={`/dashboard/chores/${task.id}`}>{task.name}</Link></h3>
                    <p className="muted text-sm">{task.category} · {task.effort_points} points · {task.priority} priority</p>
                  </div>
                  <span className="rounded-full bg-[var(--soft)] px-3 py-1 text-xs font-semibold text-[var(--accent-dark)]">
                    {statuses[task.status as keyof typeof statuses]}
                    {Date.parse(task.due_at) < now.getTime() && !["submitted", "approved", "cancelled", "overdue"].includes(task.status) && " · Overdue"}
                  </span>
                </div>
                {task.description && <p className="mt-2 text-sm">{task.description}</p>}
                <p className="muted mt-2 text-sm">Due {deadline.format(new Date(task.due_at))}</p>
                <AssignmentControls
                  householdId={id}
                  choreId={task.id}
                  assigneeId={task.assigned_to}
                  roster={roster}
                  viewerId={userId}
                  administrator={admin && !["cancelled", "approved", "submitted"].includes(task.status)}
                  offer={offers.get(task.id)}
                  history={history.get(task.id) ?? []}
                  deadline={deadline}
                  checkedAt={now.getTime()}
                />
                {admin && !["cancelled", "approved", "submitted"].includes(task.status) && (
                  <details className="mt-2 text-sm">
                    <summary className="text-link cursor-pointer">Cancel this chore</summary>
                    <div className="mt-2"><ActionForm action={cancelChore.bind(null, id, task.id)} label="Confirm cancellation" secondary>{null}</ActionForm></div>
                  </details>
                )}
              </li>
            ))}
          </ul>
          {tasks.data.length === 50 && <p className="muted mt-2 text-sm">Showing the latest 50 results. Filter by date to see earlier chores.</p>}
        </section>
        <div className="grid gap-4">
          <section className="panel">
            <h2 className="section-title mb-4">Add a one-off chore</h2>
            <ActionForm action={createChore.bind(null, id)} label="Add chore"><ChoreFields today={today} /></ActionForm>
          </section>
          <section className="panel">
            <CalendarDays className="mb-2 text-[var(--accent)]" size={21} aria-hidden="true" />
            <h2 className="section-title mb-3">Recurring chores</h2>
            {templates.data.length === 0 && <p className="muted mb-3 text-sm">No recurring chores yet.</p>}
            {templates.data.map((template) => (
              <details key={template.id} className="border-t border-[var(--line)] py-3">
                <summary className="cursor-pointer font-semibold">{template.name} <span className="muted text-sm font-normal">· {template.active ? template.recurrence : "paused"}</span></summary>
                <div className="mt-3">
                  {admin ? (
                    <ActionForm action={saveTemplate.bind(null, id, template.id)} label="Save schedule" secondary>
                      <ChoreFields today={today} recurring template={template} />
                    </ActionForm>
                  ) : <p className="muted text-sm">{template.category} · {template.effort_points} points · due at {template.due_time.slice(0, 5)}</p>}
                </div>
              </details>
            ))}
            {admin && (
              <details className="border-t border-[var(--line)] pt-3">
                <summary className="text-link cursor-pointer">Add a recurring chore</summary>
                <div className="mt-3">
                  <ActionForm action={saveTemplate.bind(null, id, null)} label="Add schedule">
                    <ChoreFields today={today} recurring />
                  </ActionForm>
                </div>
              </details>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
