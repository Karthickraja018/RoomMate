/** Shown the moment a dashboard link is clicked, while the page's data loads. */
export default function DashboardLoading() {
  return (
    <div role="status" aria-label="Loading" aria-busy="true">
      <div className="skeleton mb-2 h-8 w-56 max-w-full" />
      <div className="skeleton mb-6 h-4 w-40 max-w-full" />
      <div className="split">
        <div className="stack">
          <div className="skeleton h-40 w-full" />
          <div className="skeleton h-56 w-full" />
        </div>
        <div className="stack">
          <div className="skeleton h-24 w-full" />
          <div className="skeleton h-44 w-full" />
        </div>
      </div>
    </div>
  );
}
