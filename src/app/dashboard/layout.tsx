import { Brand } from "@/components/brand";
import Link from "next/link";
import { requireIdentity } from "@/lib/auth";
import { getMembership } from "@/lib/households";
import { signOut } from "../(auth)/actions";

export const metadata = { title: "Household" };
export const dynamic = "force-dynamic";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { email } = await requireIdentity();
  const membership = await getMembership();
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
              <Link href="/dashboard/inbox">Inbox</Link>
            </nav>
          )}
          <form action={signOut} className="flex flex-wrap items-center gap-3">
            {typeof email === "string" && <span className="muted hidden max-w-52 truncate text-sm sm:inline">{email}</span>}
            <button className="button button-secondary">Sign out</button>
          </form>
        </div>
      </header>
      <main className="wrap py-8 sm:py-10">{children}</main>
    </>
  );
}
