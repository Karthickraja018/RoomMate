import Link from "next/link";
import { redirect } from "next/navigation";
import { StatGrid } from "@/components/stat-grid";
import { requireIdentity } from "@/lib/auth";
import { householdMembers } from "@/lib/dashboard-data";
import { getMembership } from "@/lib/households";

export const metadata = { title: "Activity" };
const pageSize = 25;
const names: Record<string, string> = {
  household_created: "Created the household", invitation_created: "Created an invitation", member_joined: "Joined the household",
  member_updated: "Updated household membership", settings_updated: "Updated household settings",
  template_created: "Created a recurring chore", template_updated: "Updated a recurring chore",
  task_created: "Created a chore", task_generated: "Generated a recurring chore", task_cancelled: "Cancelled a chore",
  availability_saved: "Set availability", availability_ended: "Became available", availability_cancelled: "Cancelled an availability window",
  chore_assigned: "Assigned a chore", chore_replacement_opened: "Opened a replacement offer",
  chore_replacement_escalated: "Escalated a replacement", chore_swap_requested: "Requested a swap",
  chore_swap_accepted: "Accepted a swap", chore_swap_declined: "Declined a swap",
  chore_swap_withdrawn: "Withdrew a swap", chore_swap_closed: "Closed a swap",
  chore_progress_updated: "Updated chore progress", chore_submitted: "Submitted a chore for review",
  chore_reviewed: "Voted on a completion review", grocery_added: "Added a grocery item", grocery_removed: "Removed a grocery item",
  grocery_updated: "Updated a grocery item", grocery_chore_requested: "Requested a shopper", grocery_purchased: "Recorded a shopping trip",
  expense_created: "Recorded an expense", expense_updated: "Edited an expense",
  expense_category_updated: "Updated expense category suggestions",
  settlement_requested: "Requested a payment", settlement_cancelled: "Cancelled a payment request", settled: "Recorded a payment",
};
const expenseEvents = new Set(["expense_created", "expense_updated"]);
const settlementEvents = new Set(["settlement_requested", "settlement_cancelled", "settled"]);

function activityLink(type: string, id: string) {
  if (expenseEvents.has(type)) return `/dashboard/expenses/${id}`;
  if (settlementEvents.has(type)) return `/dashboard/expenses#settlement-${id}`;
  if (type === "grocery_purchased") return `/dashboard/groceries?state=purchased#trip-${id}`;
  if (type === "grocery_added" || type === "grocery_updated") return `/dashboard/groceries#item-${id}`;
  if (type.startsWith("chore_") || type.startsWith("task_") || type === "grocery_chore_requested") return `/dashboard/chores/${id}`;
  return null;
}

type Metrics = Record<"approved" | "chores" | "replacement_total" | "replacement_resolved" | "scheduled_today" |
  "generated_today" | "grocery_total" | "grocery_purchased" | "expenses" | "reconciled" | "participating" | "settled", number>;

export default async function Activity({ searchParams }: { searchParams: Promise<{ page?: string; scope?: string }> }) {
  const { client, userId } = await requireIdentity();
  const membership = await getMembership();
  if (!membership) redirect("/dashboard");
  const home = membership.household_id;
  const query = await searchParams;
  const mine = query.scope === "mine";
  const requested = Number(query.page);
  const page = Number.isSafeInteger(requested) && requested > 0 && requested <= 10_000 ? requested : 1;
  const start = (page - 1) * pageSize;
  let activity = client.from("household_activity").select("id,actor_id,event_type,record_id,created_at,details")
    .eq("household_id", home);
  if (mine) activity = activity.eq("actor_id", userId);
  const [household, members, events, metricsResult] = await Promise.all([
    client.from("households").select("time_zone").eq("id", home).single(),
    householdMembers(client, home),
    activity.order("created_at", { ascending: false }).order("id", { ascending: false }).range(start, start + pageSize),
    mine ? null : client.rpc("household_activity_metrics", { home }),
  ]);
  if (household.error || events.error || metricsResult?.error) throw new Error("Could not load activity.");
  const metrics = metricsResult?.data as Metrics | undefined;
  const format = new Intl.DateTimeFormat("en-IN", { timeZone: household.data.time_zone, dateStyle: "medium", timeStyle: "short" });
  const href = (target: number) => `/dashboard/activity?page=${target}${mine ? "&scope=mine" : ""}`;

  return (
    <>
      <h1 className="mb-5 text-4xl font-bold tracking-tight">Activity</h1>
      <nav aria-label="Activity scope" className="mb-5 flex gap-4 text-sm">
        <Link className="text-link" aria-current={!mine ? "page" : undefined} href="/dashboard/activity">Household</Link>
        <Link className="text-link" aria-current={mine ? "page" : undefined} href="/dashboard/activity?scope=mine">Your activity</Link>
      </nav>
      {metrics && <section className="panel mb-4">
        <h2 className="section-title mb-3">Household progress</h2>
        <StatGrid stats={[
          { label: "Chores approved", value: `${metrics.approved} / ${metrics.chores}` },
          { label: "Replacements resolved", value: `${metrics.replacement_resolved} / ${metrics.replacement_total}` },
          { label: "Scheduled chores generated today", value: `${metrics.generated_today} / ${metrics.scheduled_today}` },
          { label: "Grocery items purchased", value: `${metrics.grocery_purchased} / ${metrics.grocery_total}` },
          { label: "Expense splits reconciled", value: `${metrics.reconciled} / ${metrics.expenses}` },
          { label: "Completed repayments", value: metrics.settled },
          { label: "Roommates with verified work", value: metrics.participating },
        ]} />
      </section>}
      <section className="panel">
        <h2 className="section-title mb-3">History</h2>
        {!events.data.length && <p className="muted text-sm">No activity on this page.</p>}
        <ul className="divide-y divide-[var(--line)]">
          {events.data.slice(0, pageSize).map((event) => {
            const actor = event.actor_id ? members.find(({ id }) => id === event.actor_id)?.name ?? "Former roommate" : "RoomMate";
            const link = activityLink(event.event_type, event.record_id);
            const label = names[event.event_type] ?? event.event_type.replaceAll("_", " ");
            const detail = event.event_type === "chore_assigned" && event.details?.assignee
              ? members.find(({ id }) => id === event.details.assignee)?.name : null;
            return (
              <li key={event.id} className="flex flex-wrap items-start justify-between gap-2 py-3">
                <div>
                  {link ? <Link className="text-link text-sm" href={link}>{label}</Link> : <p className="text-sm font-semibold">{label}</p>}
                  <p className="muted text-sm">{actor}{detail && ` · Assigned to ${detail}`}</p>
                </div>
                <time className="muted text-sm" dateTime={event.created_at}>{format.format(new Date(event.created_at))}</time>
              </li>
            );
          })}
        </ul>
        {(page > 1 || events.data.length > pageSize) && (
          <nav aria-label="Activity pages" className="mt-4 flex items-center gap-4 text-sm">
            {page > 1 && <Link className="text-link" href={href(page - 1)}>Previous</Link>}
            <span>Page {page}</span>
            {events.data.length > pageSize && <Link className="text-link" href={href(page + 1)}>Next</Link>}
          </nav>
        )}
      </section>
    </>
  );
}
