import Link from "next/link";
import { redirect } from "next/navigation";
import { Avatar } from "@/components/avatar";
import { PageHead } from "@/components/page-head";
import { StatGrid } from "@/components/stat-grid";
import { Tally } from "@/components/tally";
import { requireIdentity } from "@/lib/auth";
import type { HouseholdReport } from "@/lib/contributions";
import { getMembership } from "@/lib/households";

export const metadata = { title: "Contributions" };
const periods = { week: "This week", month: "This month", all: "All time" } as const;

export default async function Contributions({ searchParams }: { searchParams: Promise<{ period?: string }> }) {
  const { client, userId } = await requireIdentity();
  const membership = await getMembership();
  if (!membership) redirect("/dashboard");
  const home = membership.household_id;
  const selected = (await searchParams).period;
  const period = selected === "week" || selected === "all" ? selected : "month";
  const [report, history] = await Promise.all([
    client.rpc("household_report", { home, period }),
    client.from("tasks").select("id,name,status,effort_points,scheduled_on").eq("household_id", home)
      .eq("assigned_to", userId).order("scheduled_on", { ascending: false }).limit(12),
  ]);
  if (report.error || history.error || !report.data) throw new Error("Could not load contributions.");
  const { counts, roommates, categories, timeline } = report.data as HouseholdReport;
  const self = roommates.find((roommate) => roommate.id === userId);
  const householdCategories = new Map<string, number>();
  for (const category of categories) {
    householdCategories.set(category.category, (householdCategories.get(category.category) ?? 0) + category.points);
  }
  const weekly = timeline.filter(({ scale }) => scale === "week");
  const monthly = timeline.filter(({ scale }) => scale === "month");
  const rankByMember = new Map(roommates.map((member, index) => [member.id, index === 0 ? 1 :
    roommates.findIndex((score) => score.points === member.points && score.completed === member.completed) + 1]));
  const workload = roommates.filter(({ active }) => active).map(({ pending_points }) => pending_points);
  const workloadGap = workload.length ? Math.max(...workload) - Math.min(...workload) : 0;

  return (
    <>
      <PageHead title="Contributions" sub="Points come from chores your roommates have approved." />
      <nav aria-label="Contribution periods" className="seg mb-4">
        {Object.entries(periods).map(([value, label]) => (
          <Link aria-current={period === value ? "page" : undefined} key={value} href={`/dashboard/contributions?period=${value}`}>{label}</Link>
        ))}
      </nav>
      <div className="split split-even">
        <div className="stack">
          <section className="panel">
            <h2 className="section-title mb-3">Household chores</h2>
            <StatGrid stats={[
              { label: "Chores", value: counts.tasks }, { label: "Approved", value: counts.done },
              { label: "Pending", value: counts.pending }, { label: "Overdue", value: counts.overdue, tone: counts.overdue ? "bad" as const : undefined },
              { label: "Need a replacement", value: counts.needs_cover }, { label: "Workload gap (pts)", value: workloadGap },
            ]} />
          </section>
          <section className="panel">
            <h2 className="section-title mb-1">Leaderboard</h2>
            <p className="muted mb-2 text-sm">{periods[period]}</p>
            <ol className="rows">
              {roommates.map((entry) => (
                <li key={entry.id}>
                  <div className="row-main">
                    <Avatar name={entry.name} id={entry.id} size={38} />
                    <div className="grow">
                      <h3 className="row-title">{rankByMember.get(entry.id)}. {entry.name}{entry.id === userId ? " (you)" : ""}{!entry.active ? " · Inactive" : ""}</h3>
                      <p className="row-meta">{entry.completed} approved · {entry.pending_points} pending pts · {entry.replacements} covers</p>
                    </div>
                    <div className="grid justify-items-end gap-0.5"><Tally count={entry.points} /><span className="text-xs font-bold">{entry.points} pts</span></div>
                  </div>
                  {entry.badges.length > 0 && <ul className="mt-2 ml-[3.1rem] flex flex-wrap gap-1">{entry.badges.map((badge) => (
                    <li key={badge} className="chip chip-warn">{badge}</li>
                  ))}</ul>}
                </li>
              ))}
            </ol>
          </section>
          <section className="panel">
            <h2 className="section-title mb-3">Verified work by category</h2>
            {householdCategories.size === 0 && <p className="muted text-sm">No verified work in this period.</p>}
            <dl className="rows">{Array.from(householdCategories.entries()).sort((a, b) => b[1] - a[1]).map(([category, points]) => (
              <div className="flex justify-between gap-2 py-2 text-sm" key={category}><dt>{category}</dt><dd>{points} points</dd></div>
            ))}</dl>
          </section>
          <section className="panel">
            <h2 className="section-title mb-3">Contribution trends</h2>
            <Trend title="Last six weeks" rows={weekly} />
            <Trend title="Last six months" rows={monthly} />
          </section>
        </div>
        <div className="stack">
          {self && (
            <section className="panel">
              <h2 className="section-title mb-3">Your contributions</h2>
              <StatGrid stats={[
                { label: "Approved today", value: self.today }, { label: "Approved this week", value: self.week },
                { label: "Approved this month", value: self.month }, { label: "Pending", value: self.pending },
                { label: "Overdue", value: self.overdue }, { label: "Pending points", value: self.pending_points },
                { label: "Lifetime points", value: self.lifetime_points }, { label: "Replacements in period", value: self.replacements },
                { label: "Participation streak", value: `${self.streak} days` }, { label: "Assignments in period", value: self.assignments },
              ]} />
              <h3 className="mt-4 text-sm font-semibold">Your verified work by category</h3>
              <ul className="mt-2 space-y-1 text-sm">{categories.filter(({ member_id }) => member_id === userId).map((entry) => (
                <li key={entry.category}>{entry.category} · {entry.completed} approved · {entry.points} points</li>
              ))}</ul>
              <Link className="text-link mt-4 inline-block text-sm" href="/dashboard/activity?scope=mine">Your activity</Link>
            </section>
          )}
          <section className="panel">
            <h2 className="section-title mb-3">Your recent chores</h2>
            {!history.data.length && <p className="muted text-sm">Your assigned chores will appear here.</p>}
            <ul className="rows">{history.data.map((task) => (
              <li className="py-2 text-sm" key={task.id}>
                <Link className="text-link" href={`/dashboard/chores/${task.id}`}>{task.name}</Link>
                <p className="muted">{task.scheduled_on} · {task.status.replaceAll("_", " ")} · {task.effort_points} points</p>
              </li>
            ))}</ul>
          </section>
        </div>
      </div>
    </>
  );
}

function Trend({ title, rows }: { title: string; rows: HouseholdReport["timeline"] }) {
  const ceiling = Math.max(1, ...rows.map(({ points }) => points));
  return (
    <div className="mb-4 last:mb-0">
      <h3 className="mb-2 text-sm font-semibold">{title}</h3>
      <ul className="grid gap-2">{rows.map((row) => (
        <li className="grid grid-cols-[6rem_1fr_3rem] items-center gap-2 text-xs" key={row.starts_on}>
          <span>{row.starts_on}</span>
          <span className="h-2.5 overflow-hidden rounded-full bg-[var(--soft)]" aria-hidden="true">
            <span className="block h-full rounded-full bg-[var(--marigold)]" style={{ width: `${row.points / ceiling * 100}%` }} />
          </span>
          <span className="text-right">{row.points} pts</span>
        </li>
      ))}</ul>
    </div>
  );
}
