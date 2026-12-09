/** Chalk tally marks: four strokes and a slash per group of five. Large totals fall back to a number. */
export function Tally({ count, draw = false, label }: { count: number; draw?: boolean; label?: string }) {
  const total = Math.max(0, Math.round(count));
  const text = label ?? `${total} ${total === 1 ? "point" : "points"}`;
  if (total === 0) return <span className="tally muted text-sm" aria-label={text}>0 pts</span>;
  if (total > 15) return <span className="tally text-sm font-bold" aria-label={text}>{total} pts</span>;

  const groups = Array.from({ length: Math.ceil(total / 5) }, (_, index) => Math.min(5, total - index * 5));
  return (
    <span className="tally" role="img" aria-label={text}>
      {groups.map((size, group) => {
        const strokes = Math.min(size, 4);
        const width = 5 + (strokes - 1) * 5 + (size === 5 ? 4 : 0);
        return (
          <svg key={group} width={width + 2} height={20} viewBox={`-1 0 ${width + 2} 20`} className={draw ? "tally-draw" : undefined} aria-hidden="true"
            fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            {Array.from({ length: strokes }, (_, stroke) => <line key={stroke} x1={2 + stroke * 5} y1="2" x2={2 + stroke * 5} y2="18" pathLength={1} />)}
            {size === 5 && <line x1="-1" y1="15" x2={width + 1} y2="5" stroke="var(--chilli)" pathLength={1} />}
          </svg>
        );
      })}
    </span>
  );
}
