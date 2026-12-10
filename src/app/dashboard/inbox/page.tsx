import Link from "next/link";
import { BellRing, Sparkles } from "lucide-react";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { PageHead } from "@/components/page-head";
import { PushSetup } from "@/components/push-settings";
import { requireIdentity } from "@/lib/auth";
import { getMembership } from "@/lib/households";
import { linkedRecord, plainEvents, tamil, titles } from "@/lib/notice-text";
import { defaultNoticePreferences, type NoticePreferences } from "@/lib/notification-preferences";
import { readInbox, saveNoticePreferences } from "./actions";

export const metadata = { title: "Inbox" };

export default async function InboxPage() {
  const { client, userId } = await requireIdentity();
  const membership = await getMembership();
  if (!membership) redirect("/dashboard");
  const id = membership.household_id;
  const [household, inbox, preferences] = await Promise.all([
    client.from("households").select("time_zone").eq("id", id).single(),
    client.from("chore_notifications").select("id, task_id, record_id, event_type, message, created_at, read_at, tasks(name)")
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
                      {prefs.tone !== "plain" && !plainEvents.has(note.event_type) && (
                        <p lang="ta" className={prefs.tone === "bold" ? "chip chip-warn my-1" : "my-0.5 text-sm"} style={prefs.tone === "bold" ? { whiteSpace: "normal" } : { color: "var(--leaf)" }}>
                          {prefs.tone === "bold" && <Sparkles aria-hidden="true" size={14} />}
                          {tamil[note.event_type] ?? "நம்ம வீட்டுச் செய்தி!"}
                        </p>
                      )}
                      {note.message && <p className="mt-1 text-sm">{note.message}</p>}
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
          <div className="disclosure-body grid gap-5">
            <PushSetup />
            <ActionForm action={saveNoticePreferences.bind(null, id)} label="Save settings">
              <label className="field">Tone
                <select name="tone" defaultValue={prefs.tone}>
                  <option value="plain">Plain</option><option value="playful">Playful Tamil</option><option value="bold">Bold Tamil</option>
                </select>
              </label>
              <label className="check"><input type="checkbox" name="sound" defaultChecked={prefs.sound} /> Play notification sounds</label>
              <p className="muted text-sm">Quiet hours mute sounds and make notifications arrive silently in {household.data.time_zone}.</p>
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
