import { money } from "@/lib/finance";
import type { Slice } from "@/lib/insights";

const point = (radius: number, turn: number) => [100 + radius * Math.sin(turn * 2 * Math.PI), 100 - radius * Math.cos(turn * 2 * Math.PI)];

/** A donut chart. Every slice is named with its amount and share in the legend, and again in a table, so colour is never the only cue. */
export function Pie({ slices, centre, title }: { slices: Slice[]; centre: string; title: string }) {
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  const starts = slices.map((_, index) => slices.slice(0, index).reduce((sum, slice) => sum + slice.value / total, 0));
  return (
    <div className="grid items-center gap-4 sm:grid-cols-[13rem_1fr]">
      <svg viewBox="0 0 200 200" role="img" aria-label={title} className="mx-auto w-52 max-w-full">
        {slices.map((slice, index) => {
          const share = slice.value / total;
          const from = starts[index];
          const label = `${slice.label}: ${money(slice.value)} (${slice.percent}%)`;
          if (share >= 0.9999) {
            return <circle key={slice.label} cx="100" cy="100" r="68" fill="none" stroke={slice.color} strokeWidth="32"><title>{label}</title></circle>;
          }
          const [x1, y1] = point(84, from), [x2, y2] = point(84, from + share), [x3, y3] = point(52, from + share), [x4, y4] = point(52, from);
          const large = share > 0.5 ? 1 : 0;
          return (
            <path key={slice.label} fill={slice.color} stroke="#fff" strokeWidth="2" strokeLinejoin="round"
              d={`M${x1} ${y1} A84 84 0 ${large} 1 ${x2} ${y2} L${x3} ${y3} A52 52 0 ${large} 0 ${x4} ${y4} Z`}><title>{label}</title></path>
          );
        })}
        <text x="100" y="97" textAnchor="middle" fontSize="15" fontWeight="700" fill="currentColor">{centre}</text>
        <text x="100" y="114" textAnchor="middle" fontSize="9" fill="currentColor" opacity=".65">total</text>
      </svg>
      <ul className="grid gap-1.5">
        {slices.map((slice) => (
          <li key={slice.label} className="flex items-center gap-2 text-sm">
            <span aria-hidden="true" className="size-3 shrink-0 rounded-sm" style={{ background: slice.color }} />
            <span className="grow">{slice.label}</span>
            <span className="muted">{slice.percent}%</span>
            <strong>{money(slice.value)}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Columns for a handful of months. The latest month is drawn in the strong colour, earlier ones lighter. */
export function Columns({ items, title }: { items: { label: string; value: number }[]; title: string }) {
  const max = Math.max(1, ...items.map((item) => item.value));
  const width = 300, height = 130, gap = 12, bar = (width - gap * (items.length + 1)) / items.length;
  return (
    <svg viewBox={`0 0 ${width} ${height + 22}`} role="img" aria-label={title} className="w-full max-w-md">
      {items.map((item, index) => {
        const tall = Math.max(item.value > 0 ? 3 : 0, (item.value / max) * (height - 18));
        const x = gap + index * (bar + gap), y = height - tall;
        const latest = index === items.length - 1;
        return (
          <g key={item.label}>
            {item.value > 0 && <path d={`M${x} ${height} V${y + 4} Q${x} ${y} ${x + 4} ${y} H${x + bar - 4} Q${x + bar} ${y} ${x + bar} ${y + 4} V${height} Z`}
              fill={latest ? "#257de0" : "#9fc4f0"}><title>{`${item.label}: ${money(item.value)}`}</title></path>}
            <text x={x + bar / 2} y={height + 15} textAnchor="middle" fontSize="10" fill="currentColor" opacity=".75">{item.label}</text>
            {item.value > 0 && <text x={x + bar / 2} y={y - 4} textAnchor="middle" fontSize="9" fill="currentColor">{money(item.value).replace(/\.00$/, "")}</text>}
          </g>
        );
      })}
    </svg>
  );
}

/** One bar per person, aligned, with the name and amount as text. */
export function PersonBars({ rows }: { rows: { label: string; value: number }[] }) {
  const max = Math.max(1, ...rows.map((row) => row.value));
  return (
    <ul className="grid gap-2">
      {rows.map((row) => (
        <li key={row.label} className="grid grid-cols-[6rem_1fr_auto] items-center gap-2 text-sm">
          <span className="truncate">{row.label}</span>
          <span className="h-3 rounded-full bg-[var(--soft)]"><span className="block h-3 rounded-full" style={{ width: `${Math.max(2, (row.value / max) * 100)}%`, background: "#257de0" }} /></span>
          <strong>{money(row.value)}</strong>
        </li>
      ))}
    </ul>
  );
}
