import { Activity, Megaphone, CalendarClock, ChevronRight, Inbox, LogOut, Trophy, Users } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PageHead } from "@/components/page-head";
import { requireIdentity } from "@/lib/auth";
import { getMembership } from "@/lib/households";
import { signOut } from "../../(auth)/actions";

export const metadata = { title: "More" };

const links = [
  { href: "/dashboard/inbox", label: "Inbox", hint: "Updates and notification settings", Icon: Inbox },
  { href: "/dashboard/board", label: "Notice board", hint: "Announcements and quick polls for the flat", Icon: Megaphone },
  { href: "/dashboard/availability", label: "Availability", hint: "Tell roommates when you can’t take chores", Icon: CalendarClock },
  { href: "/dashboard/contributions", label: "Contributions", hint: "Points, rankings, and trends", Icon: Trophy },
  { href: "/dashboard/activity", label: "Activity", hint: "Everything that happened in the house", Icon: Activity },
  { href: "/dashboard/household", label: "Household", hint: "Roommates, invites, profile, and settings", Icon: Users },
];

export default async function More() {
  const { email } = await requireIdentity();
  if (!(await getMembership())) redirect("/dashboard");
  return (
    <>
      <PageHead title="More" />
      <ul className="panel panel-flush rows">
        {links.map(({ href, label, hint, Icon }) => (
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
