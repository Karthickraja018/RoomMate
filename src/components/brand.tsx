import { House } from "lucide-react";
import Link from "next/link";

export function Brand({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="wordmark">
      <span className="brand-icon"><House aria-hidden="true" size={18} strokeWidth={2.6} /></span>
      RoomMate
    </Link>
  );
}
