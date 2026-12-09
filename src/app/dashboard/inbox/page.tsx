import Link from "next/link";
import { BellRing, Sparkles } from "lucide-react";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { PageHead } from "@/components/page-head";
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
  const unread = notifications.filter((note) => !note.read_at).length;
  return (
    <>
      <PageHead title="Inbox" sub={unread ? `${unread} unread` : "You’re all caught up"} />
      <div className="split">
        <div className="stack">
          {unread > 0 && <ActionForm action={readInbox.bind(null, id)} label="Mark all as read" secondary small>{null}</ActionForm>}
          <ul className="panel panel-flush rows">
            {notifications.length === 0 && <li className="empty">Updates about chores, groceries, and payments will appear here.</li>}
            {notifications.map((note) => {
              const task = Array.isArray(note.tasks) ? note.tasks[0] : note.tasks;
              const link = linkedRecord(note.event_type, note.record_id, note.task_id);
              const label = link ? (link.label === "View chore" && task ? task.name : link.label) : null;
              return (
                <li key={note.id} className={note.read_at ? "" : "bg-[var(--marigold-tint)]/60"}>
                  <div className="row-main items-start">
                    <span aria-hidden="true" className="mt-2 size-2.5 shrink-0 rounded-full" style={{ background: note.read_at ? "transparent" : "var(--chilli)" }} />
                    <div className="grow">
                      <h2 className={`text-base leading-snug ${note.read_at ? "font-medium" : "font-bold"}`} style={{ fontFamily: "var(--font-body), 'Nirmala UI', system-ui, sans-serif" }}>
                        {note.read_at ? "" : <span className="sr-only">Unread: </span>}{titles[note.event_type] ?? "Chore update"}
                      </h2>
                      {prefs.tone !== "plain" && (
                        <p lang="ta" className={prefs.tone === "bold" ? "chip chip-warn my-1" : "my-0.5 text-sm"} style={prefs.tone === "bold" ? { whiteSpace: "normal" } : { color: "var(--leaf)" }}>
                          {prefs.tone === "bold" && <Sparkles aria-hidden="true" size={14} />}
                          {tamil[note.event_type] ?? "நம்ம வீட்டுச் செய்தி!"}
                        </p>
                      )}
                      <p className="row-meta">{format.format(new Date(note.created_at))}</p>
                      {link && label && <Link className="text-link mt-1 inline-block text-sm" href={link.href}>{label}</Link>}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
        <details className="disclosure panel">
          <summary className="flex min-h-10 items-center gap-2 font-bold"><BellRing size={20} aria-hidden="true" />Notification settings</summary>
          <div className="disclosure-body">
            <ActionForm action={saveNoticePreferences.bind(null, id)} label="Save settings">
              <label className="field">Tone
                <select name="tone" defaultValue={prefs.tone}>
                  <option value="plain">Plain</option><option value="playful">Playful Tamil</option><option value="bold">Bold Tamil</option>
                </select>
              </label>
              <label className="check"><input type="checkbox" name="sound" defaultChecked={prefs.sound} /> Play notification sounds</label>
              <p className="muted text-sm">Quiet hours mute sounds in {household.data.time_zone}.</p>
              <div className="form-grid">
                <label className="field">Quiet from<input name="start" type="time" defaultValue={prefs.quiet_start?.slice(0, 5)} /></label>
                <label className="field">Quiet until<input name="end" type="time" defaultValue={prefs.quiet_end?.slice(0, 5)} /></label>
              </div>
              <label className="field">Minutes between sounds<input name="minutes" type="number" inputMode="numeric" min={0} max={120} required defaultValue={prefs.cooldown_minutes} /></label>
            </ActionForm>
          </div>
        </details>
      </div>
    </>
  );
}
