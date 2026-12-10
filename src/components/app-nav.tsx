"use client";

import { Activity, Megaphone, CalendarClock, CalendarDays, Ellipsis, Inbox, ListChecks, ShoppingBasket, Trophy, Users, Wallet } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Brand } from "@/components/brand";

const main = [
  { href: "/dashboard", label: "Today", Icon: CalendarDays, exact: true },
  { href: "/dashboard/chores", label: "Chores", Icon: ListChecks },
  { href: "/dashboard/groceries", label: "Groceries", Icon: ShoppingBasket },
  { href: "/dashboard/expenses", label: "Expenses", Icon: Wallet },
];
const more = [
  { href: "/dashboard/inbox", label: "Inbox", Icon: Inbox },
  { href: "/dashboard/board", label: "Notice board", Icon: Megaphone },
  { href: "/dashboard/availability", label: "Availability", Icon: CalendarClock },
  { href: "/dashboard/contributions", label: "Contributions", Icon: Trophy },
  { href: "/dashboard/activity", label: "Activity", Icon: Activity },
  { href: "/dashboard/household", label: "Household", Icon: Users },
];

function useActive() {
  const path = usePathname();
  return (href: string, exact?: boolean) => (exact ? path === href : path === href || path.startsWith(`${href}/`));
}

/** Bottom tab bar on phones, left rail on large screens. Rare destinations live under More. */
export function AppNav({ unread, children }: { unread: number; children?: ReactNode }) {
  const active = useActive();
  const moreActive = more.some(({ href }) => active(href)) || active("/dashboard/more", true);
  const count = unread > 9 ? "9+" : String(unread);

  return (
    <>
      <nav aria-label="Household" className="tabbar lg:hidden">
        {main.map(({ href, label, Icon, exact }) => (
          <Link key={href} href={href} className="tab" aria-current={active(href, exact) ? "page" : undefined}>
            <span className="tab-icon"><Icon size={21} aria-hidden="true" strokeWidth={active(href, exact) ? 2.4 : 2} /></span>{label}
          </Link>
        ))}
        <Link href="/dashboard/more" className="tab" aria-current={moreActive ? "page" : undefined}>
          <span className="tab-icon"><Ellipsis size={21} aria-hidden="true" strokeWidth={moreActive ? 2.4 : 2} /></span>More
        </Link>
      </nav>
      <nav aria-label="Household" className="rail hidden lg:flex">
        <div className="mb-4 px-2"><Brand href="/dashboard" /></div>
        {main.map(({ href, label, Icon, exact }) => (
          <Link key={href} href={href} className="rail-link" aria-current={active(href, exact) ? "page" : undefined}>
            <Icon size={20} aria-hidden="true" />{label}
          </Link>
        ))}
        <div className="rail-sep" />
        {more.map(({ href, label, Icon }) => (
          <Link key={href} href={href} className="rail-link" aria-current={active(href) ? "page" : undefined}>
            <Icon size={20} aria-hidden="true" />{label}
            {label === "Inbox" && unread > 0 && <span className="badge" aria-label={`${unread} unread`}>{count}</span>}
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


