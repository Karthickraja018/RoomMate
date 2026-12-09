import { Brand } from "@/components/brand";
import Link from "next/link";
import { requireIdentity } from "@/lib/auth";
import { getMembership } from "@/lib/households";
import { defaultNoticePreferences, type NoticePreferences } from "@/lib/notification-preferences";
import { signOut } from "../(auth)/actions";
import { HouseholdLive } from "./household-live";

export const metadata = { title: "Household" };
export const dynamic = "force-dynamic";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { client, email, userId } = await requireIdentity();
  const membership = await getMembership();
  const live = membership ? await Promise.all([
    client.from("households").select("time_zone").eq("id", membership.household_id).single(),
    client.from("notification_preferences").select("tone,sound,quiet_start,quiet_end,cooldown_minutes")
      .eq("household_id", membership.household_id).eq("member_id", userId).maybeSingle(),
  ]) : null;
  return (
    <>
      <header className="border-b border-[var(--line)] bg-white">
        <div className="wrap flex flex-wrap items-center justify-between gap-3 py-4">
          <Brand href="/dashboard" />
          {membership && (
            <nav aria-label="Household navigation" className="flex flex-wrap gap-4 text-sm font-semibold">
              <Link href="/dashboard">Household</Link>
              <Link href="/dashboard/chores">Chores</Link>
              <Link href="/dashboard/availability">Availability</Link>
              <Link href="/dashboard/groceries">Groceries</Link>
              <Link href="/dashboard/expenses">Expenses</Link>
              <Link href="/dashboard/contributions">Contributions</Link>
              <Link href="/dashboard/activity">Activity</Link>
              <Link href="/dashboard/inbox">Inbox</Link>
            </nav>
          )}
          <form action={signOut} className="flex flex-wrap items-center gap-3">
            {typeof email === "string" && <span className="muted hidden max-w-52 truncate text-sm sm:inline">{email}</span>}
            <button className="button button-secondary">Sign out</button>
          </form>
        </div>
      </header>
      <main className="wrap py-8 sm:py-10">
        {membership && live?.[0].data && <HouseholdLive member={userId} household={membership.household_id}
          preferences={(live[1].data ?? defaultNoticePreferences) as NoticePreferences} zone={live[0].data.time_zone} />}
        {children}
      </main>
    </>
  );
}
