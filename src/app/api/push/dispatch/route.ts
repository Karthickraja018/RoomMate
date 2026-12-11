import { createClient } from "@supabase/supabase-js";
import { timingSafeEqual } from "node:crypto";
import { type NextRequest, NextResponse } from "next/server";
import { money } from "@/lib/finance";
import { eventFeature } from "@/lib/household-features";
import { linkedRecord, noticeContent } from "@/lib/notice-text";
import { defaultNoticePreferences, inQuietHours, type NoticePreferences } from "@/lib/notification-preferences";
import { pushConfigured, sendPush, type PushPayload } from "@/lib/push";

export const dynamic = "force-dynamic";

const maxBatch = 200;
const maxIndividual = 3;

function authorised(request: NextRequest) {
  const secret = process.env.PUSH_DISPATCH_SECRET;
  if (!secret) return false;
  const given = Buffer.from(request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "");
  const expected = Buffer.from(secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

type Claimed = {
  id: string; household_id: string; recipient_id: string; task_id: string | null; record_id: string | null;
  event_type: string; message: string | null; tasks: { name: string } | { name: string }[] | null;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = ReturnType<typeof createClient<any>>;

/** A short line for notifications about an expense, payment or shopping item, keyed by the record they point to. */
async function recordDetails(db: Db, rows: Claimed[]) {
  const wanted = (types: string[]) => [...new Set(rows.filter((row) => row.record_id && types.includes(row.event_type)).map((row) => row.record_id!))];
  const expenseIds = wanted(["expense_added"]);
  const paymentIds = wanted(["settlement_requested", "settled", "settlement_reminder", "payment_sent", "payment_declined"]);
  const billIds = wanted(["bill_upcoming", "bill_due"]);
  const itemIds = wanted(["grocery_added"]);
  const tripIds = wanted(["grocery_purchased"]);
  const mealIds = wanted(["grocery_list_shared"]);
  const noticeIds = wanted(["notice_posted"]);
  const [expenses, payments, items, trips, meals, mealNames, bills, notices] = await Promise.all([
    expenseIds.length ? db.from("expenses").select("id, description, total_paise").in("id", expenseIds) : null,
    paymentIds.length ? db.from("settlements").select("id, amount_paise").in("id", paymentIds) : null,
    itemIds.length ? db.from("grocery_items").select("id, name").in("id", itemIds) : null,
    tripIds.length ? db.from("shopping_trips").select("id, total_paise").in("id", tripIds) : null,
    mealIds.length ? db.from("grocery_items").select("requested_for_task").in("requested_for_task", mealIds).eq("state", "pending") : null,
    mealIds.length ? db.from("tasks").select("id, name").in("id", mealIds) : null,
    billIds.length ? db.from("recurring_bills").select("id, name, amount_paise, due_day").in("id", billIds) : null,
    noticeIds.length ? db.from("notices").select("id, kind, body").in("id", noticeIds) : null,
  ]);
  const found = new Map<string, string>();
  for (const row of expenses?.data ?? []) found.set(`expense_added:${row.id}`, `${row.description} · ${money(Number(row.total_paise))}`);
  for (const row of payments?.data ?? []) {
    const amount = money(Number(row.amount_paise));
    for (const type of ["settlement_requested", "settled", "settlement_reminder", "payment_sent", "payment_declined"]) found.set(`${type}:${row.id}`, amount);
  }
  for (const row of items?.data ?? []) found.set(`grocery_added:${row.id}`, row.name);
  for (const row of trips?.data ?? []) found.set(`grocery_purchased:${row.id}`, `Spent ${money(Number(row.total_paise))}`);
  for (const bill of bills?.data ?? []) {
    const text = `${bill.name}${bill.amount_paise ? ` · ${money(Number(bill.amount_paise))}` : ""} · due on day ${bill.due_day}`;
    found.set(`bill_upcoming:${bill.id}`, text);
    found.set(`bill_due:${bill.id}`, text);
  }
  for (const row of notices?.data ?? []) found.set(`notice_posted:${row.id}`, `${row.kind === "poll" ? "Poll: " : ""}${String(row.body).slice(0, 120)}`);
  const counts = new Map<string, number>();
  for (const row of meals?.data ?? []) counts.set(row.requested_for_task, (counts.get(row.requested_for_task) ?? 0) + 1);
  for (const meal of mealNames?.data ?? []) {
    const count = counts.get(meal.id) ?? 0;
    found.set(`grocery_list_shared:${meal.id}`, `${meal.name} · ${count} item${count === 1 ? "" : "s"} to buy`);
  }
  return found;
}

/**
 * Called by the database whenever notifications are created, and once a minute to retry any that were missed.
 * It hands each new notification to the recipient's devices.
 */
export async function POST(request: NextRequest) {
  if (!authorised(request)) return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!pushConfigured() || !url || !serviceKey) return NextResponse.json({ error: "Push is not configured" }, { status: 503 });

  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const pending = await db.from("chore_notifications").select("id").is("pushed_at", null).gt("created_at", since)
    .order("created_at").limit(maxBatch);
  if (pending.error) return NextResponse.json({ error: "Could not read notifications" }, { status: 500 });
  if (!pending.data.length) return NextResponse.json({ claimed: 0, sent: 0 });

  // Claim first, so two overlapping runs never deliver the same notification twice.
  const claim = await db.from("chore_notifications").update({ pushed_at: new Date().toISOString() })
    .in("id", pending.data.map((row) => row.id)).is("pushed_at", null)
    .select("id, household_id, recipient_id, task_id, record_id, event_type, message, tasks(name)");
  if (claim.error) return NextResponse.json({ error: "Could not claim notifications" }, { status: 500 });
  const rows = claim.data as unknown as Claimed[];
  if (!rows.length) return NextResponse.json({ claimed: 0, sent: 0 });

  const recipients = [...new Set(rows.map((row) => row.recipient_id))];
  const households = [...new Set(rows.map((row) => row.household_id))];
  const [subscriptions, preferences, zones] = await Promise.all([
    db.from("push_subscriptions").select("endpoint, p256dh, auth, user_id").in("user_id", recipients),
    db.from("notification_preferences").select("household_id, member_id, tone, sound, quiet_start, quiet_end, cooldown_minutes")
      .in("household_id", households).in("member_id", recipients),
    db.from("households").select("id, time_zone, disabled_features").in("id", households),
  ]);
  if (subscriptions.error || preferences.error || zones.error) {
    await db.from("chore_notifications").update({ pushed_at: null }).in("id", rows.map((row) => row.id));
    return NextResponse.json({ error: "Could not read devices" }, { status: 500 });
  }

  // Money and shopping updates carry no chore, so look up what they were about to put in the message.
  // Extra detail is a nicety. If looking it up fails, still deliver the plain notification.
  const householdSettings = new Map(zones.data.map((home) => [home.id, home]));
  const visible = rows.filter((row) => {
    const home = householdSettings.get(row.household_id);
    const feature = eventFeature(row.event_type);
    return home && (!feature || !home.disabled_features.includes(feature));
  });
  const detail = await recordDetails(db, visible).catch(() => new Map<string, string>());

  const gone = new Set<string>();
  const delivered = new Set<string>();
  const attempted = new Set<string>();
  let sent = 0;

  for (const recipient of recipients) {
    const devices = subscriptions.data.filter((device) => device.user_id === recipient);
    const mine = visible.filter((row) => row.recipient_id === recipient);
    if (!devices.length || !mine.length) continue;

    const messages: { rows: Claimed[]; payload: PushPayload }[] = mine.length > maxIndividual
      ? [{ rows: mine, payload: { title: `${mine.length} new updates`, body: "Open RoomMate to catch up.", url: "/dashboard/inbox", tag: "roommate-inbox" } }]
      : mine.map((row) => {
        const prefs = (preferences.data.find((entry) => entry.household_id === row.household_id && entry.member_id === recipient)
          ?? defaultNoticePreferences) as NoticePreferences;
        const zone = householdSettings.get(row.household_id)?.time_zone ?? "UTC";
        const task = Array.isArray(row.tasks) ? row.tasks[0] : row.tasks;
        const content = noticeContent(row.event_type, prefs.tone, row.message ?? (row.record_id ? detail.get(`${row.event_type}:${row.record_id}`) : null) ?? task?.name);
        return {
          rows: [row],
          payload: {
            ...content,
            url: linkedRecord(row.event_type, row.record_id, row.task_id)?.href ?? "/dashboard/inbox",
            tag: `roommate-${row.id}`,
            silent: inQuietHours(prefs, zone),
          },
        };
      });

    for (const message of messages) {
      const results = await Promise.all(devices.map(async (device) => ({ device, result: await sendPush(device, message.payload) })));
      for (const { device, result } of results) {
        if (result === "gone") gone.add(device.endpoint);
        if (result === "sent") { sent += 1; message.rows.forEach((row) => delivered.add(row.id)); }
        if (result === "failed") message.rows.forEach((row) => attempted.add(row.id));
      }
    }
  }

  if (gone.size) await db.from("push_subscriptions").delete().in("endpoint", [...gone]);
  // A notification no device accepted because of a temporary problem is released so the next run retries it.
  const retry = [...attempted].filter((id) => !delivered.has(id));
  if (retry.length) await db.from("chore_notifications").update({ pushed_at: null }).in("id", retry);

  return NextResponse.json({ claimed: rows.length, sent, removed: gone.size, retry: retry.length });
}
