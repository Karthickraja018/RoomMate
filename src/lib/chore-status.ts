export const choreStatuses = {
  scheduled: "Scheduled", available: "Needs someone", assigned: "Assigned", accepted: "Accepted",
  in_progress: "In progress", submitted: "Awaiting review", approved: "Done", rejected: "Needs rework",
  overdue: "Overdue", reassigned: "Reassigned", escalated: "Needs an admin", cancelled: "Cancelled",
} as const;

export type ChoreStatus = keyof typeof choreStatuses;
export const finishedStatuses = ["submitted", "approved", "cancelled"];
export const workStatuses = ["assigned", "accepted", "in_progress", "reassigned", "overdue", "rejected"];

export function choreStatusLabel(status: string) {
  return choreStatuses[status as ChoreStatus] ?? status.replaceAll("_", " ");
}

export function choreStatusTone(status: string) {
  if (status === "approved") return "chip-ok";
  if (["overdue", "rejected", "escalated"].includes(status)) return "chip-bad";
  if (status === "available") return "chip-warn";
  if (status === "submitted") return "chip-info";
  if (["in_progress", "accepted"].includes(status)) return "chip-solid";
  return "";
}
