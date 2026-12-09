import Link from "next/link";
import { BellRing, Sparkles } from "lucide-react";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { requireIdentity } from "@/lib/auth";
import { getMembership } from "@/lib/households";
import { defaultNoticePreferences, type NoticePreferences } from "@/lib/notification-preferences";
import { readInbox, saveNoticePreferences } from "./actions";

export const metadata = { title: "Inbox" };

const titles: Record<string, string> = {
  assigned: "A chore was assigned to you",
  replacement_open: "A chore needs someone to take it",
  replacement_escalated: "A replacement needs an administrator",
  replacement_claimed: "A roommate took your chore",
  replacement_assigned: "Your chore was reassigned",
  swap_requested: "A roommate requested a swap",
  swap_accepted: "Your swap was accepted",
  swap_declined: "Your swap was declined",
  swap_closed: "A chore swap was closed",
  review_requested: "A chore is ready for review",
  review_approved: "Your chore was approved",
  review_rejected: "Your chore needs rework",
  availability_changed: "A roommate changed availability",
  deadline_soon: "A chore is due soon",
  deadline_passed: "A chore deadline has passed",
  grocery_added: "An item was added to the shopping list",
  grocery_requested: "The household needs a shopper",
  grocery_assigned: "A roommate took the shopping chore",
  grocery_purchased: "A shopping trip was recorded",
  expense_added: "A household expense was recorded",
  settlement_requested: "A roommate requested a payment",
  settled: "A payment was recorded",
};

const tamil: Record<string, string> = {
  assigned: "இது நம்ம வேலை!",
  deadline_soon: "நேரம் நெருங்குது!",
  deadline_passed: "நேரம் போயிடுச்சு!",
  review_approved: "சூப்பர், வேலை முடிஞ்சது!",
  review_rejected: "இன்னொரு ரவுண்டு!",
  grocery_purchased: "லிஸ்ட் ரெடி, சாமானும் ரெடி!",
};

function linkedRecord(type: string, record: string | null, task: string | null) {
  if (record && type === "expense_added") return { href: `/dashboard/expenses/${record}`, label: "View expense" };
  if (record && (type === "settlement_requested" || type === "settled")) {
    return { href: `/dashboard/expenses#settlement-${record}`, label: "View payment" };
  }
  if (record && type === "grocery_purchased") return { href: `/dashboard/groceries?state=purchased#trip-${record}`, label: "View shopping trip" };
  if (record && type === "grocery_added") return { href: `/dashboard/groceries#item-${record}`, label: "View shopping list" };
  if (type === "grocery_requested" || type === "grocery_assigned") return { href: "/dashboard/groceries", label: "View shopping responsibility" };
  if (type === "availability_changed") return { href: "/dashboard/availability", label: "View availability" };
  return task ? { href: `/dashboard/chores/${task}`, label: "View chore" } : null;
}

export default async function InboxPage() {
  const { client, userId } = await requireIdentity();
  const membership = await getMembership();
  if (!membership) redirect("/dashboard");
  const id = membership.household_id;
  const [household, inbox, preferences] = await Promise.all([
    client.from("households").select("time_zone").eq("id", id).single(),
    client.from("chore_notifications").select("id, task_id, record_id, event_type, created_at, read_at, tasks(name)")
      .eq("household_id", id).eq("recipient_id", userId).order("created_at", { ascending: false }).limit(50),
    client.from("notification_preferences").select("tone,sound,quiet_start,quiet_end,cooldown_minutes")
      .eq("household_id", id).eq("member_id", userId).maybeSingle(),
  ]);
  if (household.error || inbox.error || preferences.error) throw new Error("Could not load inbox.");
  const prefs = (preferences.data ?? defaultNoticePreferences) as NoticePreferences;
  const format = new Intl.DateTimeFormat("en-IN", {
    timeZone: household.data.time_zone, dateStyle: "medium", timeStyle: "short",
  });
  const notifications = inbox.data;
  return (
    <>
      <h1 className="mb-6 text-4xl font-bold tracking-tight">Inbox</h1>
      <div className="grid items-start gap-4 lg:grid-cols-[1.4fr_1fr]">
      <section className="panel">
        {notifications.length === 0 && <p className="muted">Updates about chores, groceries, and payments will appear here.</p>}
        {notifications.some((note) => !note.read_at) && (
          <ActionForm action={readInbox.bind(null, id)} label="Mark all as read" secondary>{null}</ActionForm>
        )}
        <ul className="divide-y divide-[var(--line)]">
          {notifications.map((note) => {
            const task = Array.isArray(note.tasks) ? note.tasks[0] : note.tasks;
            const link = linkedRecord(note.event_type, note.record_id, note.task_id);
            return (
              <li className="flex flex-wrap items-start justify-between gap-3 py-4" key={note.id}>
                <div>
                  <h2 className={note.read_at ? "font-medium" : "font-bold"}>{titles[note.event_type] ?? "Chore update"}</h2>
                  {prefs.tone !== "plain" && (
                    <p lang="ta" className={prefs.tone === "bold" ? "my-1 inline-flex items-center gap-2 rounded-lg bg-[var(--soft)] px-2 py-1 text-sm font-bold text-[var(--accent-dark)]" : "my-1 text-sm text-[var(--accent-dark)]"}>
                      {prefs.tone === "bold" && <Sparkles aria-hidden="true" size={15} />}
                      {tamil[note.event_type] ?? "நம்ம வீட்டுச் செய்தி!"}
                    </p>
                  )}
                  {link && (
                    <Link className="text-link mt-1 block text-sm" href={link.href}>
                      {link.label === "View chore" && task ? task.name : link.label}
                    </Link>
                  )}
                  <p className="muted mt-1 text-sm">{format.format(new Date(note.created_at))}</p>
                </div>
                {!note.read_at && <span className="rounded-full bg-[var(--soft)] px-2.5 py-1 text-xs font-semibold">Unread</span>}
              </li>
            );
          })}
        </ul>
      </section>
      <section className="panel">
        <BellRing className="mb-2 text-[var(--accent)]" size={21} aria-hidden="true" />
        <h2 className="section-title mb-3">Notification preferences</h2>
        <ActionForm action={saveNoticePreferences.bind(null, id)} label="Save preferences" secondary>
          <label className="field">Tone
            <select name="tone" defaultValue={prefs.tone}>
              <option value="plain">Plain</option><option value="playful">Playful Tamil</option><option value="bold">Bold Tamil</option>
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="sound" defaultChecked={prefs.sound} /> Play optional notification sounds</label>
          <p className="muted text-sm">Quiet hours mute sounds in {household.data.time_zone}.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="field">Quiet hours start<input name="start" type="time" defaultValue={prefs.quiet_start?.slice(0, 5)} /></label>
            <label className="field">Quiet hours end<input name="end" type="time" defaultValue={prefs.quiet_end?.slice(0, 5)} /></label>
          </div>
          <label className="field">Minutes between sounds<input name="minutes" type="number" min={0} max={120} required defaultValue={prefs.cooldown_minutes} /></label>
        </ActionForm>
      </section>
      </div>
    </>
  );
}
