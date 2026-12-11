import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHead } from "@/components/page-head";
import { StatGrid } from "@/components/stat-grid";
import { requireIdentity } from "@/lib/auth";
import { householdMembers } from "@/lib/dashboard-data";
import { activityLabels as names } from "@/lib/activity-labels";
import { getMembership } from "@/lib/households";

export const metadata = { title: "Activity" };
const pageSize = 25;
const expenseEvents = new Set(["expense_created", "expense_updated"]);
const settlementEvents = new Set(["settlement_requested", "settlement_cancelled", "settled"]);

function activityLink(type: string, id: string) {
  if (type === "task_deleted" || type === "template_deleted") return null;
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
  const [members, events, metricsResult] = await Promise.all([
    householdMembers(client, home),
    activity.order("created_at", { ascending: false }).order("id", { ascending: false }).range(start, start + pageSize),
    mine ? null : client.rpc("household_activity_metrics", { home }),
  ]);
  if (events.error || metricsResult?.error) throw new Error("Could not load activity.");
  const metrics = metricsResult?.data as Metrics | undefined;
  const disabled = membership.disabledFeatures;
  const format = new Intl.DateTimeFormat("en-IN", { timeZone: membership.time_zone, dateStyle: "medium", timeStyle: "short" });
  const href = (target: number) => `/dashboard/activity?page=${target}${mine ? "&scope=mine" : ""}`;

  return (
    <>
      <PageHead title="Activity" sub="See what’s changed around the flat" />
      <nav aria-label="Activity scope" className="seg mb-4">
        <Link aria-current={!mine ? "page" : undefined} href="/dashboard/activity">Household</Link>
        <Link aria-current={mine ? "page" : undefined} href="/dashboard/activity?scope=mine">Yours</Link>
      </nav>
      {metrics && <section className="panel mb-4">
        <h2 className="section-title mb-3">Household progress</h2>
        <StatGrid stats={[
          { label: "Chores approved", value: `${metrics.approved} / ${metrics.chores}` },
          { label: "Replacements resolved", value: `${metrics.replacement_resolved} / ${metrics.replacement_total}` },
          { label: "Scheduled chores generated today", value: `${metrics.generated_today} / ${metrics.scheduled_today}` },
          ...(!disabled.includes("groceries") ? [{ label: "Grocery items purchased", value: `${metrics.grocery_purchased} / ${metrics.grocery_total}` }] : []),
          ...(!disabled.includes("expenses") ? [
            { label: "Expense splits reconciled", value: `${metrics.reconciled} / ${metrics.expenses}` },
            { label: "Completed repayments", value: metrics.settled },
          ] : []),
          ...(!disabled.includes("contributions") ? [{ label: "Roommates with verified work", value: metrics.participating }] : []),
        ]} />
      </section>}
      <section>
        <div className="section-head"><h2 className="section-title">History</h2></div>
        <ul className="panel panel-flush rows">
          {!events.data.length && <li className="empty">No activity on this page.</li>}
          {events.data.slice(0, pageSize).map((event) => {
            const actor = event.actor_id ? members.find(({ id }) => id === event.actor_id)?.name ?? "Former roommate" : "RoomMate";
            const link = activityLink(event.event_type, event.record_id);
            const label = names[event.event_type] ?? event.event_type.replaceAll("_", " ");
            const detail = event.event_type === "chore_assigned" && event.details?.assignee
              ? members.find(({ id }) => id === event.details.assignee)?.name : null;
            return (
              <li key={event.id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-0.5">
                <div>
                  {link ? <Link className="text-link text-sm" href={link}>{label}</Link> : <p className="text-sm font-semibold">{label}</p>}
                  <p className="row-meta">{actor}{detail && ` · Assigned to ${detail}`}</p>
                </div>
                <time className="row-meta" dateTime={event.created_at}>{format.format(new Date(event.created_at))}</time>
              </li>
            );
          })}
        </ul>
        {(page > 1 || events.data.length > pageSize) && (
          <nav aria-label="Activity pages" className="mt-4 flex items-center gap-4 text-sm font-semibold">
            {page > 1 && <Link className="text-link" href={href(page - 1)}>Previous</Link>}
            <span>Page {page}</span>
            {events.data.length > pageSize && <Link className="text-link" href={href(page + 1)}>Next</Link>}
          </nav>
        )}
      </section>
    </>
  );
}
