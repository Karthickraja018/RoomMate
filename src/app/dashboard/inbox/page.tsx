import Link from "next/link";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { requireIdentity } from "@/lib/auth";
import { getMembership } from "@/lib/households";
import { readInbox } from "./actions";

export const metadata = { title: "Inbox" };

const titles: Record<string, string> = {
  assigned: "A chore was assigned to you",
  replacement_open: "A chore needs someone to take it",
  replacement_escalated: "A replacement needs an administrator",
};

export default async function InboxPage() {
  const { client, userId } = await requireIdentity();
  const membership = await getMembership();
  if (!membership) redirect("/dashboard");
  const id = membership.household_id;
  const [household, inbox] = await Promise.all([
    client.from("households").select("time_zone").eq("id", id).single(),
    client.from("chore_notifications").select("id, task_id, event_type, created_at, read_at, tasks(name, scheduled_on)")
      .eq("household_id", id).eq("recipient_id", userId).order("created_at", { ascending: false }).limit(50),
  ]);
  if (household.error || inbox.error) throw new Error("Could not load inbox.");
  const format = new Intl.DateTimeFormat("en-IN", {
    timeZone: household.data.time_zone, dateStyle: "medium", timeStyle: "short",
  });
  const notifications = inbox.data;
  return (
    <>
      <h1 className="mb-6 text-4xl font-bold tracking-tight">Inbox</h1>
      <section className="panel max-w-3xl">
        {notifications.length === 0 && <p className="muted">Chore assignments and replacement requests will appear here.</p>}
        {notifications.some((note) => !note.read_at) && (
          <ActionForm action={readInbox.bind(null, id)} label="Mark all as read" secondary>{null}</ActionForm>
        )}
        <ul className="divide-y divide-[var(--line)]">
          {notifications.map((note) => {
            const task = Array.isArray(note.tasks) ? note.tasks[0] : note.tasks;
            return (
              <li className="flex flex-wrap items-start justify-between gap-3 py-4" key={note.id}>
                <div>
                  <h2 className={note.read_at ? "font-medium" : "font-bold"}>{titles[note.event_type] ?? "Chore update"}</h2>
                  {task && (
                    <Link className="text-link mt-1 inline-block text-sm" href={`/dashboard/chores?date=${task.scheduled_on}#chore-${note.task_id}`}>
                      {task.name}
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
    </>
  );
}
