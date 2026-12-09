import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import type { ReactNode } from "react";

export function PageHead({ title, sub, back, children }: {
  title: string; sub?: ReactNode; back?: { href: string; label: string }; children?: ReactNode;
}) {
  return (
    <div>
      {back && <Link href={back.href} className="back-link"><ChevronLeft size={18} aria-hidden="true" />{back.label}</Link>}
      <header className="page-head">
        <div>
          <h1 className="page-title">{title}</h1>
          {sub && <p className="page-sub">{sub}</p>}
        </div>
        {children}
      </header>
    </div>
  );
}
