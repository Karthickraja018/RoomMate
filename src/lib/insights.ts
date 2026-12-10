/** Chart colours in a fixed order: they pass the colour-blind and contrast checks as a set, so never reorder or add to them. */
export const chartColors = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2"];
export const otherColor = "#8a8f98";

export type Slice = { label: string; value: number; color: string; percent: number };

/** Splits a total into at most `max` named slices and folds the small remainder into "Other". */
export function buildSlices(totals: Map<string, number>, max = 6): Slice[] {
  const sorted = [...totals].filter(([, value]) => value > 0).sort((a, b) => b[1] - a[1]);
  const sum = sorted.reduce((total, [, value]) => total + value, 0);
  if (sum === 0) return [];
  const kept = sorted.length > max + 1 ? sorted.slice(0, max) : sorted;
  const rest = sorted.slice(kept.length).reduce((total, [, value]) => total + value, 0);
  const rows = rest > 0 ? [...kept, ["Other", rest] as [string, number]] : kept;
  return rows.map(([label, value], index) => ({
    label, value, color: label === "Other" && rest > 0 && index === rows.length - 1 ? otherColor : chartColors[index % chartColors.length],
    percent: Math.round((value / sum) * 100),
  }));
}

export const monthOf = (day: string) => day.slice(0, 7);

/** The last `count` months ending at `current` (YYYY-MM), oldest first. */
export function recentMonths(current: string, count = 6) {
  const [year, month] = current.split("-").map(Number);
  return Array.from({ length: count }, (_, back) => {
    const date = new Date(Date.UTC(year, month - 1 - (count - 1 - back), 1));
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}

export function monthLabel(key: string, long = false) {
  const [year, month] = key.split("-").map(Number);
  return new Intl.DateTimeFormat("en-IN", { month: long ? "long" : "short", year: long ? "numeric" : undefined, timeZone: "UTC" })
    .format(new Date(Date.UTC(year, month - 1, 1)));
}
