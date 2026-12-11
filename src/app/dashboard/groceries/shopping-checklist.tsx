"use client";

import { Check } from "lucide-react";
import { useState, useTransition } from "react";
import { amountInput } from "@/lib/finance";
import { pickItem } from "./actions";

type Props = {
  home: string; id: string; name: string; quantity: number; unit: string;
  picked: boolean; pickedQuantity: number | null; pricePaise: number | null;
  showCosts: boolean;
  /** Only the roommate on the shopping chore can tick items. */
  editable: boolean;
};

/** One line of the shopping to-do list: tick it off and note what it cost. */
export function ChecklistRow({ home, id, name, quantity, unit, picked: initialPicked, pickedQuantity, pricePaise, editable, showCosts }: Props) {
  const [picked, setPicked] = useState(initialPicked);
  const [amount, setAmount] = useState(pricePaise ? amountInput(pricePaise) : "");
  const [saved, setSaved] = useState(pricePaise ? amountInput(pricePaise) : "");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function save(nextPicked: boolean, nextAmount: string) {
    const previousPicked = picked;
    setError(null);
    startTransition(async () => {
      const result = await pickItem(home, id, nextPicked, pickedQuantity ?? quantity, nextAmount);
      if (result.error) {
        setError(result.error);
        setPicked(previousPicked);
        return;
      }
      setSaved(nextAmount);
    });
  }

  if (!editable) {
    return <span className={`font-semibold ${picked ? "muted line-through" : ""}`}>
      {picked && <Check size={16} className="mr-1 inline" aria-hidden="true" />}{name}{picked && <span className="sr-only"> (in the basket)</span>}
    </span>;
  }

  return (
    <div className="grid gap-1">
      <div className="flex items-center gap-3">
        <label className="check grow">
          <input type="checkbox" checked={picked} disabled={pending}
            onChange={(event) => { save(event.target.checked, amount); setPicked(event.target.checked); }} />
          <span className={picked ? "muted line-through" : "font-semibold"}>{name}</span>
        </label>
        {picked && showCosts && (
          <label className="flex shrink-0 items-center gap-1 text-sm">
            <span aria-hidden="true">₹</span>
            <input aria-label={`Amount spent on ${name}`} inputMode="decimal" placeholder="0" value={amount} disabled={pending}
              className="w-24 rounded-lg border border-[var(--line-strong)] bg-white px-2 py-1.5"
              onChange={(event) => setAmount(event.target.value)}
              onBlur={() => { if (amount !== saved) save(true, amount); }} />
          </label>
        )}
      </div>
      <p className="row-meta ml-7">{quantity} {unit}</p>
      {error && <p role="alert" className="feedback feedback-error">{error}</p>}
    </div>
  );
}
