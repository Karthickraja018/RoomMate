"use client";

export default function DashboardError({ reset }: { reset: () => void }) {
  return (
    <section className="panel">
      <h1 className="section-title">Your household could not load</h1>
      <button className="button mt-4" onClick={reset}>Try again</button>
    </section>
  );
}
