import { LogOut } from "lucide-react";
import { Suspense } from "react";
import { PushPrompt } from "@/components/push-settings";
import { SignOutForm } from "@/components/sign-out-form";
import { AppNav, InboxBell } from "@/components/app-nav";
import { Brand } from "@/components/brand";
import { requireIdentity } from "@/lib/auth";
import { getNoticePreferences } from "@/lib/dashboard-data";
import { getMembership } from "@/lib/households";
import { defaultNoticePreferences, type NoticePreferences } from "@/lib/notification-preferences";
import { Toaster } from "@/components/toaster";
import { ActionForm } from "@/components/action-form";
import { setMemberView } from "./actions";
import { HouseholdLive } from "./household-live";

export const metadata = { title: "Household" };
export const dynamic = "force-dynamic";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { client, email, userId } = await requireIdentity();
  const membership = await getMembership();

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

  const unread = client.from("chore_notifications").select("id", { count: "exact", head: true })
    .eq("household_id", membership.household_id).eq("recipient_id", userId).is("read_at", null)
    .then(({ count }) => count ?? 0);

  return (
    <>
      <a className="skip-link" href="#dashboard-content">Skip to content</a>
      <Toaster />
      <AppNav disabledFeatures={membership.disabledFeatures} inboxBadge={<Suspense fallback={null}><InboxBadge count={unread} /></Suspense>}>{signOutForm}</AppNav>
      <div className="app-body">
        <header className="app-top">
          <div className="app-top-inner">
            <Brand href="/dashboard" />
            <Suspense fallback={<InboxBell unread={0} />}><DashboardInboxBell count={unread} /></Suspense>
          </div>
        </header>
        <main className="page" id="dashboard-content" tabIndex={-1}>
          {membership.isAdmin && (
            <div className="view-bar">
              <p className={membership.adminView ? "text-sm font-semibold" : "chip chip-info"}>{membership.adminView ? "Admin view" : "Member view"}</p>
              <ActionForm key={String(membership.adminView)} action={setMemberView.bind(null, membership.adminView)}
                label={membership.adminView ? "Switch to Member view" : "Back to Admin view"} secondary small>{null}</ActionForm>
            </div>
          )}
          <Suspense fallback={null}>
            <DashboardHouseholdLive household={membership.household_id} zone={membership.time_zone} />
          </Suspense>
          {children}
          <PushPrompt />
        </main>
      </div>
    </>
  );
}

async function InboxBadge({ count }: { count: PromiseLike<number> }) {
  const unread = await count;
  return unread > 0 ? <span className="badge" aria-label={`${unread} unread`}>{unread > 9 ? "9+" : unread}</span> : null;
}

async function DashboardInboxBell({ count }: { count: PromiseLike<number> }) {
  return <InboxBell unread={await count} />;
}

async function DashboardHouseholdLive({ household, zone }: { household: string; zone: string }) {
  const { client, userId } = await requireIdentity();
  const { data } = await getNoticePreferences(client, household, userId);
  return <HouseholdLive member={userId} household={household} preferences={(data ?? defaultNoticePreferences) as NoticePreferences} zone={zone} />;
}
