export function StatGrid({ stats }: { stats: { label: string; value: number | string }[] }) {
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {stats.map(({ label, value }) => (
        <div className="rounded-lg bg-[var(--soft)] p-3" key={label}>
          <dt className="muted text-xs font-medium">{label}</dt>
          <dd className="mt-1 text-xl font-bold tracking-tight">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
