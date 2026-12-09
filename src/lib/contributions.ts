export type ContributionMember = {
  id: string; name: string; active: boolean; points: number; completed: number; pending: number;
  pending_points: number; overdue: number; replacements: number; assignments: number;
  today: number; week: number; month: number; lifetime_points: number; streak: number; badges: string[];
};
export type HouseholdReport = {
  counts: { tasks: number; done: number; pending: number; overdue: number; needs_cover: number };
  roommates: ContributionMember[];
  categories: { member_id: string; category: string; completed: number; points: number }[];
  timeline: { starts_on: string; scale: "week" | "month"; points: number }[];
};
