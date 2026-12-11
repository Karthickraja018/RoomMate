export const householdFeatures = {
  groceries: { label: "Groceries", description: "Shared shopping list and trips" },
  expenses: { label: "Expenses", description: "Shared bills, balances, and payments" },
  board: { label: "Notice board", description: "Household announcements and polls" },
  contributions: { label: "Contributions", description: "Chore points, rankings, and reports" },
  availability: { label: "Availability", description: "Busy, away, and leave periods" },
} as const;

export type HouseholdFeature = keyof typeof householdFeatures;
export const featureKeys = Object.keys(householdFeatures) as HouseholdFeature[];

export function isHouseholdFeature(value: unknown): value is HouseholdFeature {
  return typeof value === "string" && Object.hasOwn(householdFeatures, value);
}

export function eventFeature(event: string): HouseholdFeature | undefined {
  if (event.startsWith("grocery_")) return "groceries";
  if (/^(expense_|settlement_|payment_|bill_)/.test(event) || event === "settled" || event === "weekly_summary") return "expenses";
  if (event.startsWith("notice_")) return "board";
  if (event.startsWith("availability_")) return "availability";
}
