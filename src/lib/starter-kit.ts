/** Common chores and bills a new flat can add in one tap. Weekdays count from Monday as 1. */
export const starterChores = [
  { key: "dishes", name: "Wash the dishes", category: "Kitchen", recurrence: "daily", weekday: null, time: "21:00", points: 2, note: "Every day" },
  { key: "trash", name: "Take out the trash", category: "Waste", recurrence: "daily", weekday: null, time: "20:00", points: 1, note: "Every day" },
  { key: "cook", name: "Cook dinner", category: "Cooking", recurrence: "daily", weekday: null, time: "20:30", points: 3, note: "Every day · the cook can list groceries for the buyer" },
  { key: "groceries", name: "Buy groceries", category: "Groceries", recurrence: "weekly", weekday: 6, time: "18:00", points: 2, note: "Saturdays · the buyer gets the shopping list" },
  { key: "floor", name: "Sweep and mop the floor", category: "Cleaning", recurrence: "weekly", weekday: 6, time: "12:00", points: 3, note: "Saturdays" },
  { key: "bathroom", name: "Clean the bathroom", category: "Cleaning", recurrence: "weekly", weekday: 7, time: "12:00", points: 3, note: "Sundays" },
] as const;

export const starterBills = [
  { key: "rent", name: "Rent", category: "Rent", day: 1, fixed: true },
  { key: "electricity", name: "Electricity", category: "Electricity", day: 10, fixed: false },
  { key: "wifi", name: "Wifi", category: "Internet", day: 5, fixed: true },
  { key: "water", name: "Water", category: "Water", day: 10, fixed: false },
  { key: "gas", name: "Cooking gas", category: "Cooking gas", day: 15, fixed: false },
] as const;

export const starterChoreKeys = starterChores.map((chore) => chore.key) as [string, ...string[]];
export const starterBillKeys = starterBills.map((bill) => bill.key) as [string, ...string[]];
