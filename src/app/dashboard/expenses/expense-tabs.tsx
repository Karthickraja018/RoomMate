import Link from "next/link";

const tabs = [
  { key: "shared", href: "/dashboard/expenses", label: "Shared" },
  { key: "insights", href: "/dashboard/expenses/insights", label: "Insights" },
  { key: "private", href: "/dashboard/expenses/personal", label: "Private" },
] as const;

/** Moves between the shared ledger, the charts and the person's own private spending. */
export function ExpenseTabs({ active }: { active: (typeof tabs)[number]["key"] }) {
  return (
    <nav aria-label="Expenses" className="mb-4 flex gap-2">
      {tabs.map((tab) => (
        <Link key={tab.key} href={tab.href} aria-current={tab.key === active ? "page" : undefined}
          className={`button button-small${tab.key === active ? "" : " button-secondary"}`}>{tab.label}</Link>
      ))}
    </nav>
  );
}
