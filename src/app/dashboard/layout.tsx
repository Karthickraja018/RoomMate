import { LogOut } from "lucide-react";
import { PushPrompt } from "@/components/push-settings";
import { SignOutForm } from "@/components/sign-out-form";
import { AppNav, InboxBell } from "@/components/app-nav";
import { Brand } from "@/components/brand";
import { requireIdentity } from "@/lib/auth";
import { getMembership } from "@/lib/households";
import { defaultNoticePreferences, type NoticePreferences } from "@/lib/notification-preferences";
import { Toaster } from "@/components/toaster";
import { HouseholdLive } from "./household-live";

export const metadata = { title: "Household" };
export const dynamic = "force-dynamic";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { client, email, userId } = await requireIdentity();
  const membership = await getMembership();
  const live = membership ? await Promise.all([
    client.from("notification_preferences").select("tone,sound,quiet_start,quiet_end,cooldown_minutes")
      .eq("household_id", membership.household_id).eq("member_id", userId).maybeSingle(),
    client.from("chore_notifications").select("id", { count: "exact", head: true })
      .eq("household_id", membership.household_id).eq("recipient_id", userId).is("read_at", null),
  ]) : null;
  const unread = live?.[1].count ?? 0;

  const signOutForm = (
    <SignOutForm className="grid gap-2">
      {typeof email === "string" && <p className="muted truncate px-2 text-sm">{email}</p>}
      <button className="button button-secondary button-small"><LogOut size={16} aria-hidden="true" />Sign out</button>
    </SignOutForm>
  );

  if (!membership) {
    return (
      <>
        <Toaster />
        <header className="app-top" style={{ display: "block" }}>
          <div className="app-top-inner"><Brand href="/dashboard" />
            <SignOutForm><button className="button button-secondary button-small"><LogOut size={16} aria-hidden="true" />Sign out</button></SignOutForm>
          </div>
        </header>
        <main className="page">{children}</main>
      </>
    );
  }

  return (
    <>
      <Toaster />
      <AppNav unread={unread}>{signOutForm}</AppNav>
      <div className="app-body">
        <header className="app-top">
          <div className="app-top-inner"><Brand href="/dashboard" /><InboxBell unread={unread} /></div>
        </header>
        <main className="page">
          <PushPrompt />
          {live && <HouseholdLive member={userId} household={membership.household_id}
            preferences={(live[0].data ?? defaultNoticePreferences) as NoticePreferences} zone={membership.time_zone} />}
          {children}
        </main>
      </div>
    </>
  );
}
