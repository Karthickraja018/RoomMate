"use client";

export default function DashboardError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <section className="panel mx-auto max-w-md">
      <h1 className="section-title">This page didn’t load</h1>
      <p className="muted mt-1 text-sm">Check your connection, then try again.</p>
      {error.digest && <p className="muted mt-2 text-xs">Reference: {error.digest}</p>}
      <button className="button mt-4" onClick={reset}>Try again</button>
    </section>
  );
}
