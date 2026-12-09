import { ArrowRight, CalendarDays, Check, ListChecks, ShoppingBasket, Wallet } from "lucide-react";
import Link from "next/link";
import { Brand } from "@/components/brand";

const chores = [
  { name: "Cook dinner", owner: "Meera", points: 5, complete: false },
  { name: "Wash the vessels", owner: "Arun", points: 3, complete: false },
  { name: "Take out the bins", owner: "Kavi", points: 1, complete: true },
];

export default function Home() {
  return (
    <div className="landing min-h-screen">
      <header className="wrap flex flex-wrap items-center justify-between gap-4 py-5">
        <Brand />
        <Link href="/login" className="button button-secondary">Sign in</Link>
      </header>
      <main className="wrap">
        <section className="grid items-center gap-9 py-12 md:grid-cols-[1fr_1fr] md:gap-12 md:py-22">
          <div>
            <h1 className="max-w-xl text-5xl leading-[.99] font-extrabold tracking-[-.065em] sm:text-6xl lg:text-7xl">
              Make shared living a little <span className="text-[var(--accent)]">easier.</span>
            </h1>
            <p className="muted mt-6 max-w-md text-lg leading-relaxed">
              Give your flatmates one place for chores, grocery runs, and the bills you split.
            </p>
            <Link href="/register" className="button mt-8">Get started <ArrowRight size={17} aria-hidden="true" /></Link>
          </div>
          <div className="preview rounded-[1.65rem] border border-[#e0d3fa] p-4 sm:p-8">
            <figure className="rounded-2xl border border-[#e6ddf8] bg-white p-5 shadow-[0_18px_48px_#492b8a1f] sm:p-6">
              <figcaption className="muted flex items-center gap-2 text-sm"><CalendarDays size={16} aria-hidden="true" /> Example household</figcaption>
              <p className="mt-2 text-2xl font-bold tracking-tight">Today at Maple House</p>
              <ul className="mt-4 divide-y divide-[var(--line)]">
                {chores.map((chore) => (
                  <li key={chore.name} className="flex items-center justify-between gap-3 py-3">
                    <span className="flex items-center gap-3">
                      <span className={chore.complete ? "grid size-7 shrink-0 place-items-center rounded-full bg-emerald-100 text-emerald-800" : "size-7 shrink-0 rounded-full border border-[#ddd3ef]"}>
                        {chore.complete && <Check size={15} aria-label="Completed" />}
                      </span>
                      <span><span className="block text-sm font-semibold">{chore.name}</span><span className="muted text-xs">{chore.owner}</span></span>
                    </span>
                    <span className="shrink-0 rounded-full bg-[var(--soft)] px-2.5 py-1 text-xs font-semibold text-[var(--accent-dark)]">{chore.points} pt{chore.points === 1 ? "" : "s"}</span>
                  </li>
                ))}
              </ul>
            </figure>
          </div>
        </section>
        <section aria-label="Household tools" className="grid gap-4 pb-10 sm:grid-cols-3">
          {[
            { Icon: ListChecks, title: "Chores", description: "See who’s on duty and what still needs a hand." },
            { Icon: ShoppingBasket, title: "Groceries", description: "Keep one list for the next shopping run." },
            { Icon: Wallet, title: "Expenses", description: "Split the household bills and track repayments." },
          ].map(({ Icon, title, description }) => (
            <div className="panel" key={title}>
              <Icon className="mb-3 text-[var(--accent)]" size={22} aria-hidden="true" />
              <h2 className="font-bold">{title}</h2>
              <p className="muted mt-1 text-sm">{description}</p>
            </div>
          ))}
        </section>
      </main>
    </div>
  );
}
