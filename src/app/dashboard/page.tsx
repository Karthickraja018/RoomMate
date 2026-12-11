import { ChevronRight, House, Plus, ShoppingBasket, Wallet } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { Avatar } from "@/components/avatar";
import { StatusChip } from "@/components/status-chip";
import { Tally } from "@/components/tally";
import { requireIdentity } from "@/lib/auth";
import { activityLabels } from "@/lib/activity-labels";
import { finishedStatuses, workStatuses } from "@/lib/chore-status";
import type { HouseholdReport } from "@/lib/contributions";
import { householdMembers } from "@/lib/dashboard-data";
import { zoneFormats } from "@/lib/format";
import { money } from "@/lib/finance";
import { getMembership } from "@/lib/households";
import { createHousehold } from "./actions";
import { SetupPanel } from "./setup-panel";
import { TimeZone } from "./time-zone-field";

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const { client, userId } = await requireIdentity();
  const [membership, query] = await Promise.all([
    getMembership(),
    searchParams,
  ]);

  const signOutError = query.status === "sign-out-failed"
    ? <p role="alert" className="feedback feedback-error mb-4">Sign-out failed. Try again.</p>
    : null;

  if (!membership) {
    const profile = await client.from("profiles").select("display_name").eq("id", userId).single();
    if (profile.error) throw new Error("Could not load profile.");
    const firstName = profile.data.display_name.split(" ")[0];
    return (
      <div className="mx-auto max-w-xl">
        {signOutError}
        <h1 className="page-title">Welcome, {firstName}</h1>
        <p className="page-sub mb-6">Start a household for your flat, or join one a roommate already made.</p>
        <div className="stack">
          <section className="panel">
            <House className="mb-2" size={22} aria-hidden="true" />
            <h2 className="section-title mb-3">Create a household</h2>
            <ActionForm action={createHousehold} label="Create household">
              <label className="field">Household name<input name="name" required minLength={2} maxLength={80} placeholder="Maple House" /></label>
              <TimeZone id="onboarding-timezones" />
            </ActionForm>
          </section>
          <section className="panel tone-warn panel-tint">
            <h2 className="section-title">Got an invitation?</h2>
            <p className="muted mt-1 mb-3 text-sm">Open the link a roommate sent you, or paste the code.</p>
            <Link className="button button-secondary" href="/join">Enter an invitation code</Link>
          </section>
        </div>
      </div>
    );
  }

  const householdId = membership.household_id;
  const fmt = zoneFormats(membership.time_zone);
  const groceriesEnabled = !membership.disabledFeatures.includes("groceries");
  const expensesEnabled = !membership.disabledFeatures.includes("expenses");
  const contributionsEnabled = !membership.disabledFeatures.includes("contributions");
  const progress = contributionsEnabled ? client.rpc("household_report", { home: householdId, period: "week" })
    .then(({ data, error }) => ({ report: data as HouseholdReport | null, error })) : null;
  const setup = membership.adminView ? Promise.all([
    client.from("task_templates").select("id", { count: "exact", head: true }).eq("household_id", householdId),
    expensesEnabled ? client.from("recurring_bills").select("id", { count: "exact", head: true }).eq("household_id", householdId) : null,
  ]) : null;
  const [people, balance, recent, today, mine, setupCounts] = await Promise.all([
    householdMembers(client, householdId),
    expensesEnabled ? client.rpc("household_balances", { target_household: householdId }).select("net_paise").eq("member_id", userId).maybeSingle() : null,
    client.from("household_activity").select("id,event_type,created_at,actor_id").eq("household_id", householdId)
      .order("created_at", { ascending: false }).limit(4),
    client.from("tasks").select("id,name,status,due_at,assigned_to,effort_points").eq("household_id", householdId)
      .eq("scheduled_on", fmt.today).neq("status", "cancelled").order("due_at").limit(12),
    client.from("tasks").select("id,name,status,due_at,effort_points").eq("household_id", householdId)
      .eq("assigned_to", userId).in("status", workStatuses).order("due_at").limit(8),
    setup,
  ]);
  if (balance?.error || recent.error) throw new Error("Could not load household.");
  if (today.error || mine.error) throw new Error("Could not load today's chores.");
  const net = balance?.data?.net_paise ?? 0;
  const name = (id: string | null) => (id ? people.find((person) => person.id === id)?.name ?? "Former roommate" : null);
  const now = new Date().getTime();
  const hasOverdue = mine.data.some((chore) => Date.parse(chore.due_at) < now);
  const balanceTone = net > 0 ? "tone-ok" : net < 0 ? "tone-bad" : "";

  return (
    <>
      {signOutError}
      <header className="page-head">
        <div>
          <h1 className="page-title">Today</h1>
          <p className="page-sub">{fmt.heading} · {membership.name}</p>
        </div>
      </header>
      <div className="split">
        <div className="stack">
          <section className="panel panel-flush today-list">
            <div className="today-list-head">
              <div>
                <h2 className="section-title">Your turn</h2>
                {hasOverdue && <p className="row-meta">Overdue chores first</p>}
              </div>
              <Link className="text-link text-sm" href="/dashboard/chores?scope=mine">My chores</Link>
            </div>
            <ul className="rows">
              {mine.data.length === 0 && <li className="empty">Nothing assigned to you right now. Check <Link className="text-link" href="/dashboard/chores">the chore list</Link> for anything that needs someone.</li>}
              {mine.data.map((chore) => {
                const late = Date.parse(chore.due_at) < now;
                return (
                  <li key={chore.id}>
                    <Link href={`/dashboard/chores/${chore.id}`} className="row-link row-main">
                      <span className="grow">
                        <span className="row-title block">{chore.name}</span>
                        <span className="row-meta flex flex-wrap items-center gap-x-2">Due {fmt.when(chore.due_at)} {contributionsEnabled && <Tally count={chore.effort_points} />}</span>
                      </span>
                      <StatusChip status={chore.status} late={late && chore.status !== "overdue"} />
                      <ChevronRight size={18} className="muted shrink-0" aria-hidden="true" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </section>

          <section>
            <div className="section-head"><h2 className="section-title">In the house today</h2>
              <Link className="text-link text-sm" href="/dashboard/chores?scope=all">Full schedule</Link></div>
            <ul className="panel panel-flush rows">
              {today.data.length === 0 && <li className="empty">Nothing scheduled today.</li>}
              {today.data.map((chore) => (
                <li key={chore.id}>
                  <Link href={`/dashboard/chores/${chore.id}`} className="row-link row-main">
                    {chore.assigned_to ? <Avatar name={name(chore.assigned_to) ?? "?"} id={chore.assigned_to} size={34} />
                      : <span className="avatar" style={{ width: 34, height: 34, border: "1.5px dashed var(--line-strong)" }} aria-hidden="true"><Plus size={16} /></span>}
                    <span className="grow">
                      <span className="row-title block">{chore.name}</span>
                      <span className="row-meta block">{name(chore.assigned_to) ?? "Nobody yet"} · {fmt.when(chore.due_at)}</span>
                    </span>
                    <StatusChip status={chore.status} late={Date.parse(chore.due_at) < now
                      && !finishedStatuses.includes(chore.status) && chore.status !== "overdue"} />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </div>

        <div className="stack">
          {setupCounts && !setupCounts.some((result) => result?.error) && (
            <SetupPanel householdId={householdId} members={people.filter((person) => person.active).length}
              chores={setupCounts[0].count ?? 0} bills={setupCounts[1] ? setupCounts[1].count ?? 0 : null} groceriesEnabled={groceriesEnabled} />
          )}
          {(groceriesEnabled || expensesEnabled) && (
            <div className="flex flex-wrap gap-3" aria-label="Quick actions" role="group">
              {groceriesEnabled && <Link href="/dashboard/groceries?add=1" className="button button-secondary button-small"><ShoppingBasket size={18} aria-hidden="true" />Add grocery</Link>}
              {expensesEnabled && <Link href="/dashboard/expenses?add=1" className="button button-secondary button-small"><Wallet size={18} aria-hidden="true" />Add expense</Link>}
            </div>
          )}
          {expensesEnabled && <Link href="/dashboard/expenses" className={`panel panel-tint row-main ${balanceTone}`}>
            <span className="grow">
              <span className="row-meta block">Your balance</span>
              <span className="section-title block">{net > 0 ? `You’re owed ${money(net)}` : net < 0 ? `You owe ${money(-net)}` : "You’re all settled up"}</span>
            </span>
            <ChevronRight size={20} aria-hidden="true" />
          </Link>}

          {progress && <Suspense fallback={<div className="skeleton h-52" role="status" aria-label="Loading weekly totals" />}>
            <WeeklySummary progress={progress} userId={userId} />
          </Suspense>}

          <section>
            <div className="section-head"><h2 className="section-title">Lately</h2>
              <Link className="text-link text-sm" href="/dashboard/activity">History</Link></div>
            <ul className="panel panel-flush rows">
              {recent.data.length === 0 && <li className="empty">Activity will show up here.</li>}
              {recent.data.map((entry) => (
                <li key={entry.id} className="row-main">
                  <span className="grow">
                    <span className="row-title block text-[.95rem]">{activityLabels[entry.event_type] ?? entry.event_type.replaceAll("_", " ")}</span>
                    <span className="row-meta block">{name(entry.actor_id) ?? "RoomMate"} · <time dateTime={entry.created_at}>{fmt.long.format(new Date(entry.created_at))}</time></span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </>
  );
}

async function WeeklySummary({ progress, userId }: {
  progress: PromiseLike<{ report: HouseholdReport | null; error: unknown }>;
  userId: string;
}) {
  const { report, error } = await progress;
  if (error) throw new Error("Could not load weekly totals.");
  if (!report) return null;
  const points = report.roommates.find((member) => member.id === userId)?.points ?? 0;

  return (
    <section className="panel">
      <h2 className="section-title mb-3">This week</h2>
      <div className="mb-3 flex items-center justify-between gap-3 rounded-xl bg-[var(--soft)] px-3 py-3">
        <span><span className="row-meta block">Your points</span><span className="font-bold">{points} approved</span></span>
        <Tally count={points} draw />
      </div>
      <dl className="tiles">
        {[
          { label: "Pending", value: report.counts.pending, tone: "" },
          { label: "Overdue", value: report.counts.overdue, tone: report.counts.overdue ? "tile-bad" : "" },
          { label: "Need a replacement", value: report.counts.needs_cover, tone: report.counts.needs_cover ? "tile-warn" : "" },
        ].map(({ label, value, tone }) => <div className={`tile ${tone}`} key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <Link className="text-link mt-3 inline-block text-sm" href="/dashboard/contributions">See who’s done what</Link>
    </section>
  );
}
