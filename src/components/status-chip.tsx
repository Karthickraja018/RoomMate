import { choreStatusLabel, choreStatusTone } from "@/lib/chore-status";

export function StatusChip({ status, late }: { status: string; late?: boolean }) {
  return <span className={`chip ${late ? "chip-bad" : choreStatusTone(status)}`}>{late ? `${choreStatusLabel(status)} · late` : choreStatusLabel(status)}</span>;
}
