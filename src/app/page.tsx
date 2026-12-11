import { Check, ListChecks, ShoppingBasket, Wallet } from "lucide-react";
import Link from "next/link";
import { Avatar } from "@/components/avatar";
import { Brand } from "@/components/brand";
import { Tally } from "@/components/tally";

const chores = [
  { name: "Cook dinner", owner: "Meera", points: 5, done: false, late: false },
  { name: "Wash the vessels", owner: "Arun", points: 3, done: false, late: true },
  { name: "Take out the bins", owner: "Kavi", points: 1, done: true, late: false },
];

export default function Home() {
  return (
    <div className="landing min-h-dvh">
      <header className="wrap flex items-center justify-between gap-4 py-4">
        <Brand />
        <Link href="/login" className="button button-secondary button-small">Sign in</Link>
      </header>
      <main className="wrap pb-16">
        <section className="grid items-center gap-10 pt-6 pb-12 md:grid-cols-[1.05fr_1fr] md:gap-14 md:pt-16 md:pb-20">
          <div>
            <h1 className="max-w-xl text-[2.6rem] leading-[1.02] font-extrabold tracking-[-.04em] sm:text-6xl" style={{ fontFamily: "var(--font-display)" }}>
              Who’s on dishes tonight?
            </h1>
            <p className="mt-5 max-w-md text-lg leading-relaxed text-[var(--muted)]">
              RoomMate keeps your flat’s chores, grocery list, and shared bills in one place everyone can open on their phone.
            </p>
            <div className="mt-7 grid max-w-sm grid-cols-2 gap-3">
              <Link href="/register" className="button">Get started</Link>
              <Link href="/login" className="button button-secondary">Sign in</Link>
            </div>
          </div>
          <div className="relative sm:mb-20">
            <figure className="board">
              <figcaption className="board-bar"><span>Today at Maple House</span><span className="chip">Wed 9 Dec</span></figcaption>
              <ul className="rows">
                {chores.map((chore) => (
                  <li key={chore.name} className="row-main">
                    <span className={chore.done ? "grid size-8 shrink-0 place-items-center rounded-full bg-[var(--leaf)] text-white" : "size-8 shrink-0 rounded-full border-2 border-[var(--line-strong)]"}>
                      {chore.done && <Check size={17} aria-label="Done" />}
                    </span>
                    <span className="grow">
                      <span className="row-title block" style={chore.done ? { textDecoration: "line-through", color: "var(--muted)" } : undefined}>{chore.name}</span>
                      <span className="row-meta flex items-center gap-1.5"><Avatar name={chore.owner} size={18} />{chore.owner}{chore.late && <span className="chip chip-bad">Late</span>}</span>
                    </span>
                    <Tally count={chore.points} draw />
                  </li>
                ))}
              </ul>
              <div className="tone-bad flex items-center justify-between gap-3 px-4 py-3 text-sm font-semibold"><span>You owe Arun</span><span>₹ 480</span></div>
            </figure>
            <p className="sticky-note absolute top-full left-6 mt-2 hidden w-44 text-sm sm:block">Milk, eggs, dish soap. Urgent!</p>
          </div>
        </section>
        <section aria-label="What RoomMate does" className="grid gap-6 border-t border-[var(--line-strong)] pt-8 sm:grid-cols-3">
          {[
            { Icon: ListChecks, title: "Chores", description: "See who’s on duty, swap when plans change, and earn points for work that’s checked off." },
            { Icon: ShoppingBasket, title: "Groceries", description: "One shared list. Whoever goes shopping records what they bought." },
            { Icon: Wallet, title: "Expenses", description: "Split rent and bills any way you like, and see exactly who owes whom." },
          ].map(({ Icon, title, description }) => (
            <div key={title} className="flex gap-3">
              <Icon className="mt-1 shrink-0" size={22} aria-hidden="true" />
              <div><h2 className="font-bold" style={{ fontFamily: "var(--font-display)" }}>{title}</h2><p className="muted mt-1 text-[.95rem]">{description}</p></div>
            </div>
          ))}
        </section>
      </main>
    </div>
  );
}
