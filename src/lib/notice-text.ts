import type { NoticePreferences } from "@/lib/notification-preferences";

export const titles: Record<string, string> = {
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
  settlement_reminder: "A payment is waiting for you",
  payment_sent: "A roommate says they paid you",
  payment_declined: "A payment wasn’t confirmed",
  bill_upcoming: "A shared bill is due soon",
  bill_due: "A bill is due. Add the amount",
  weekly_summary: "Your week at home",
  weekly_chore_summary: "Your week at home",
  notice_posted: "New on the notice board",
  payment_cancelled: "A payment was cancelled",
  grocery_list_shared: "Groceries needed for a meal",
};

export const tamil: Record<string, string> = {
  assigned: "இது நம்ம வேலை!",
  deadline_soon: "நேரம் நெருங்குது!",
  deadline_passed: "நேரம் போயிடுச்சு!",
  review_approved: "சூப்பர், வேலை முடிஞ்சது!",
  review_rejected: "இன்னொரு ரவுண்டு!",
  grocery_purchased: "லிஸ்ட் ரெடி, சாமானும் ரெடி!",
};

/** Money and board updates carry their own plain message, so the playful line is left off them. */
export const plainEvents = new Set([
  "expense_added", "settlement_requested", "settled", "settlement_reminder", "payment_sent", "payment_declined",
  "bill_upcoming", "bill_due", "weekly_summary", "weekly_chore_summary", "notice_posted", "payment_cancelled",
]);

export function linkedRecord(type: string, record: string | null, task: string | null) {
  if (record && type === "expense_added") return { href: `/dashboard/expenses/${record}`, label: "View expense" };
  if (record && (["settlement_requested", "settled", "settlement_reminder", "payment_sent", "payment_declined", "payment_cancelled"].includes(type))) {
    return { href: `/dashboard/expenses#settlement-${record}`, label: "View payment" };
  }
  if (record && type === "grocery_purchased") return { href: `/dashboard/groceries?state=purchased#trip-${record}`, label: "View shopping trip" };
  if (record && type === "grocery_added") return { href: `/dashboard/groceries#item-${record}`, label: "View shopping list" };
  if (type === "notice_posted") return { href: "/dashboard/board", label: "Open the board" };
  if (type === "weekly_summary" || type === "weekly_chore_summary") return { href: "/dashboard", label: "Open RoomMate" };
  if (type === "bill_due") return { href: "/dashboard/expenses?add=1", label: "Add the amount" };
  if (type === "bill_upcoming") return { href: "/dashboard/expenses", label: "View bills" };
  if (type === "grocery_list_shared") return { href: "/dashboard/groceries", label: "View shopping list" };
  if (type === "grocery_requested" || type === "grocery_assigned") return { href: "/dashboard/groceries", label: "View shopping responsibility" };
  if (type === "availability_changed") return { href: "/dashboard/availability", label: "View availability" };
  return task ? { href: `/dashboard/chores/${task}`, label: "View chore" } : null;
}

/** The text for one notification, shared by the inbox and by notifications outside the app. */
export function noticeContent(event: string, tone: NoticePreferences["tone"], detail?: string | null) {
  const lines = [detail, tone === "plain" || plainEvents.has(event) ? null : tamil[event] ?? "நம்ம வீட்டுச் செய்தி!"].filter(Boolean);
  return { title: titles[event] ?? "Chore update", body: lines.join(" · ") };
}
