export function StatGrid({ stats }: { stats: { label: string; value: number | string; tone?: "bad" | "warn" }[] }) {
  return (
    <dl className="tiles">
      {stats.map(({ label, value, tone }) => (
        <div className={tone ? `tile tile-${tone}` : "tile"} key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
