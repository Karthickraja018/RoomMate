"use client";

import { Activity, Megaphone, CalendarClock, CalendarDays, Ellipsis, Inbox, ListChecks, ShoppingBasket, Trophy, Users, Wallet } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Brand } from "@/components/brand";
import type { HouseholdFeature } from "@/lib/household-features";

const main = [
  { href: "/dashboard", label: "Today", Icon: CalendarDays, exact: true },
  { href: "/dashboard/chores", label: "Chores", Icon: ListChecks },
  { href: "/dashboard/groceries", label: "Groceries", Icon: ShoppingBasket, feature: "groceries" },
  { href: "/dashboard/expenses", label: "Expenses", Icon: Wallet, feature: "expenses" },
] as const;
const more = [
  { href: "/dashboard/inbox", label: "Inbox", Icon: Inbox },
  { href: "/dashboard/board", label: "Notice board", Icon: Megaphone, feature: "board" },
  { href: "/dashboard/availability", label: "Availability", Icon: CalendarClock, feature: "availability" },
  { href: "/dashboard/contributions", label: "Contributions", Icon: Trophy, feature: "contributions" },
  { href: "/dashboard/activity", label: "Activity", Icon: Activity },
  { href: "/dashboard/household", label: "Household", Icon: Users },
] as const;

function useActive() {
  const path = usePathname();
  return (href: string, exact?: boolean) => (exact ? path === href : path === href || path.startsWith(`${href}/`));
}

/** Bottom tab bar on phones, left rail on large screens. Rare destinations live under More. */
export function AppNav({ disabledFeatures, inboxBadge, children }: {
  disabledFeatures: HouseholdFeature[]; inboxBadge: ReactNode; children?: ReactNode;
}) {
  const active = useActive();
  const mainLinks = main.filter((link) => !("feature" in link) || !disabledFeatures.includes(link.feature));
  const moreLinks = more.filter((link) => !("feature" in link) || !disabledFeatures.includes(link.feature));
  const moreActive = moreLinks.some(({ href }) => active(href)) || active("/dashboard/more", true);

  return (
    <>
      <nav aria-label="Household" className="tabbar lg:hidden">
        {mainLinks.map((link) => {
          const { href, label, Icon } = link;
          const current = active(href, "exact" in link && link.exact);
          return <Link key={href} href={href} className="tab" aria-current={current ? "page" : undefined}>
            <span className="tab-icon"><Icon size={21} aria-hidden="true" strokeWidth={current ? 2.4 : 2} /></span>{label}
          </Link>;
        })}
        <Link href="/dashboard/more" className="tab" aria-current={moreActive ? "page" : undefined}>
          <span className="tab-icon"><Ellipsis size={21} aria-hidden="true" strokeWidth={moreActive ? 2.4 : 2} /></span>More
        </Link>
      </nav>
      <nav aria-label="Household" className="rail hidden lg:flex">
        <div className="mb-4 px-2"><Brand href="/dashboard" /></div>
        {mainLinks.map(({ href, label, Icon }) => (
          <Link key={href} href={href} className="rail-link" aria-current={active(href, href === "/dashboard") ? "page" : undefined}>
            <Icon size={20} aria-hidden="true" />{label}
          </Link>
        ))}
        <div className="rail-sep" />
        {moreLinks.map(({ href, label, Icon }) => (
          <Link key={href} href={href} className="rail-link" aria-current={active(href) ? "page" : undefined}>
            <Icon size={20} aria-hidden="true" />{label}
            {label === "Inbox" && inboxBadge}
          </Link>
        ))}
        <div className="mt-auto pt-6">{children}</div>
      </nav>
    </>
  );
}

export function InboxBell({ unread }: { unread: number }) {
  const active = useActive();
  return (
    <Link href="/dashboard/inbox" className="icon-btn" aria-label={unread ? `Inbox, ${unread} unread` : "Inbox"} aria-current={active("/dashboard/inbox") ? "page" : undefined}>
      <Inbox size={22} aria-hidden="true" />
      {unread > 0 && <span className="badge" aria-hidden="true">{unread > 9 ? "9+" : unread}</span>}
    </Link>
  );
}


