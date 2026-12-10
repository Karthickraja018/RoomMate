import { z } from "zod";

export const splitMethods = {
  equal: "Equal shares",
  selected: "Equal shares for selected roommates",
  consumption: "By consumption",
  percentage: "By percentage",
  custom: "Custom amounts",
} as const;
export type SplitMethod = keyof typeof splitMethods;
export type LedgerMember = { id: string; name: string; active: boolean };

export const expenseCategories = ["Rent", "Electricity", "Water", "Internet", "Groceries", "Cooking gas", "Cleaning supplies", "Household essentials", "Maintenance", "Other"];

export const personalCategories = ["Food", "Travel", "Shopping", "Bills", "Health", "Entertainment", "Personal care", "Other"];

export function categorySuggestions(overrides: { name: string; enabled: boolean }[]) {
  const enabled = new Map(expenseCategories.map((name) => [name.toLowerCase(), name]));
  for (const category of overrides) {
    const key = category.name.toLowerCase();
    if (category.enabled) enabled.set(key, category.name);
    else enabled.delete(key);
  }
  return [...enabled.values()];
}

export function decimalUnits(value: FormDataEntryValue | null, places = 2): number | null {
  if (typeof value !== "string" || !/^\d{1,16}(?:\.\d+)?$/.test(value.trim())) return null;
  const [whole, fraction = ""] = value.trim().split(".");
  if (fraction.length > places) return null;
  const units = BigInt(whole + fraction.padEnd(places, "0"));
  return units <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(units) : null;
}

export function amountInput(amount: number, places = 2) {
  const digits = String(amount).padStart(places + 1, "0");
  return `${digits.slice(0, -places)}.${digits.slice(-places)}`;
}

const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
export function money(paise: number) {
  const [whole, fraction] = amountInput(Math.abs(paise)).split(".");
  return (paise < 0 ? "−" : "") + rupees.formatToParts(BigInt(whole))
    .map((part) => part.type === "fraction" ? fraction : part.value).join("");
}

export function splitInput(form: FormData) {
  const method = z.enum(["equal", "selected", "consumption", "custom", "percentage"]).safeParse(form.get("method"));
  const participants = z.array(z.uuid()).min(1).max(6).safeParse(form.getAll("beneficiary"));
  if (!method.success || !participants.success || new Set(participants.data).size !== participants.data.length) return null;
  const beneficiaries = participants.data.map((member_id) => ({
    member_id,
    basis: method.data === "equal" || method.data === "selected" ? 1
      : decimalUnits(form.get(`basis-${member_id}`), method.data === "consumption" ? 3 : 2),
  }));
  if (beneficiaries.some(({ basis }) => basis === null)) return null;
  return { method: method.data, beneficiaries };
}

export function simplifyBalances(balances: { member_id: string; net_paise: number }[]) {
  const sorted = [...balances].sort((a, b) => a.net_paise - b.net_paise || a.member_id.localeCompare(b.member_id));
  const debtors = sorted.filter((item) => item.net_paise < 0).map((item) => ({ id: item.member_id, amount: -item.net_paise }));
  const creditors = sorted.filter((item) => item.net_paise > 0).reverse().map((item) => ({ id: item.member_id, amount: item.net_paise }));
  const payments: { sender: string; receiver: string; amount: number }[] = [];
  let debit = 0;
  let credit = 0;
  while (debit < debtors.length && credit < creditors.length) {
    const from = debtors[debit];
    const to = creditors[credit];
    const amount = Math.min(from.amount, to.amount);
    payments.push({ sender: from.id, receiver: to.id, amount });
    from.amount -= amount;
    to.amount -= amount;
    if (from.amount === 0) debit++;
    if (to.amount === 0) credit++;
  }
  return payments;
}

/** A link that opens the phone's UPI app with the payee and amount filled in. Needs the paise amount, as the app stores it. */
export function upiLink(upiId: string, payee: string, paise: number) {
  const params = new URLSearchParams({ pa: upiId, pn: payee, am: amountInput(paise), cu: "INR", tn: "RoomMate" });
  return `upi://pay?${params.toString().replaceAll("+", "%20").replaceAll("%40", "@")}`;
}
