import { CalendarDays, ListChecks } from "lucide-react";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ActionForm } from "@/components/action-form";
import { requireIdentity } from "@/lib/auth";
import { getMembership } from "@/lib/households";
import { cancelChore, createChore, saveTemplate } from "./actions";
import { ChoreFields } from "./chore-fields";

export const metadata = { title: "Chores" };

const statuses = {
  scheduled: "Scheduled", available: "Available for acceptance", assigned: "Assigned", accepted: "Accepted",
  in_progress: "In progress", submitted: "Submitted for verification", approved: "Approved", rejected: "Rejected",
  overdue: "Overdue", reassigned: "Reassigned", escalated: "Escalated", cancelled: "Cancelled",
};

export default async function Chores({ searchParams }: { searchParams: Promise<{ status?: string; date?: string }> }) {
  const { client } = await requireIdentity();
  const membership = await getMembership();
  if (!membership) redirect("/dashboard");
  const id = membership.household_id;
  const admin = membership.role === "admin";
  const filters = await searchParams;
  const status = filters.status && Object.hasOwn(statuses, filters.status) ? filters.status : undefined;
  const date = z.iso.date().safeParse(filters.date).data;
  let taskQuery = client.from("tasks")
    .select("id, name, description, category, priority, effort_points, scheduled_on, due_at, status")
    .eq("household_id", id);
  if (status) taskQuery = taskQuery.eq("status", status);
  if (date) taskQuery = taskQuery.eq("scheduled_on", date);
  const [household, tasks, templates] = await Promise.all([
    client.from("households").select("time_zone").eq("id", id).single(),
    taskQuery.order("scheduled_on", { ascending: false }).order("due_at").limit(50),
    client.from("task_templates").select("id, name, description, category, priority, effort_points, evidence_required, recurrence, weekday, due_time, starts_on, active")
      .eq("household_id", id).order("name"),
  ]);
  if (household.error || tasks.error || templates.error) throw new Error("Could not load chores.");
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
              <li className="py-4" key={task.id}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="font-bold">{task.name}</h3>
                    <p className="muted text-sm">{task.category} · {task.effort_points} points · {task.priority} priority</p>
                  </div>
                  <span className="rounded-full bg-[var(--soft)] px-3 py-1 text-xs font-semibold text-[var(--accent-dark)]">{statuses[task.status as keyof typeof statuses]}</span>
                </div>
                {task.description && <p className="mt-2 text-sm">{task.description}</p>}
                <p className="muted mt-2 text-sm">Due {deadline.format(new Date(task.due_at))}</p>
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
