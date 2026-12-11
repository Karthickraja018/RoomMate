import { Activity, Megaphone, CalendarClock, ChevronRight, Inbox, LogOut, Trophy, Users } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHead } from "@/components/page-head";
import { requireIdentity } from "@/lib/auth";
import { getMembership } from "@/lib/households";
import { householdFeatures, isHouseholdFeature } from "@/lib/household-features";
import { signOut } from "../../(auth)/actions";

export const metadata = { title: "More" };

const links = [
  { href: "/dashboard/inbox", label: "Inbox", hint: "Updates and notification settings", Icon: Inbox },
  { href: "/dashboard/board", label: "Notice board", hint: "Announcements and quick polls for the flat", Icon: Megaphone, feature: "board" },
  { href: "/dashboard/availability", label: "Availability", hint: "Tell roommates when you can’t take chores", Icon: CalendarClock, feature: "availability" },
  { href: "/dashboard/contributions", label: "Contributions", hint: "Points, rankings, and trends", Icon: Trophy, feature: "contributions" },
  { href: "/dashboard/activity", label: "Activity", hint: "Everything that happened in the house", Icon: Activity },
  { href: "/dashboard/household", label: "Household", hint: "Roommates, invites, profile, and settings", Icon: Users },
] as const;

export default async function More({ searchParams }: { searchParams: Promise<{ disabled?: string }> }) {
  const { email } = await requireIdentity();
  const membership = await getMembership();
  if (!membership) redirect("/dashboard");
  const { disabled } = await searchParams;
  const blocked = isHouseholdFeature(disabled) && membership.disabledFeatures.includes(disabled) ? householdFeatures[disabled] : null;
  const visible = links.filter((link) => !("feature" in link) || !membership.disabledFeatures.includes(link.feature));
  return (
    <>
      <PageHead title="More" sub="Household tools and account settings" />
      {blocked && <div className="feedback mb-4" role="status">
        <p>Your flat has turned off {blocked.label}.</p>
        {membership.adminView && <Link className="text-link mt-1 inline-block" href="/dashboard/household#features">Manage household features</Link>}
      </div>}
      <ul className="panel panel-flush rows">
        {visible.map(({ href, label, hint, Icon }) => (
          <li key={href}>
            <Link href={href} className="row-link row-main">
              <span className="avatar" style={{ width: 40, height: 40, background: "var(--soft)" }}><Icon size={20} aria-hidden="true" /></span>
              <span className="grow"><span className="row-title block">{label}</span><span className="row-meta block">{hint}</span></span>
              <ChevronRight size={20} className="muted" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
      <form action={signOut} className="mt-6 grid gap-2">
        {typeof email === "string" && <p className="muted text-sm">Signed in as {email}</p>}
        <button className="button button-secondary justify-self-start"><LogOut size={18} aria-hidden="true" />Sign out</button>
      </form>
    </>
  );
}
