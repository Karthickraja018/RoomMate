"use client";

import { useState } from "react";
import { amountInput, splitMethods, type LedgerMember, type SplitMethod } from "@/lib/finance";

type Props = {
  members: LedgerMember[];
  initialMethod?: SplitMethod;
  initialShares?: Record<string, number>;
};

export function SplitFields({ members, initialMethod = "equal", initialShares }: Props) {
  const [method, setMethod] = useState(initialMethod);
  const [participants, setParticipants] = useState(() => new Set(initialShares ? Object.keys(initialShares) : members.filter((m) => m.active).map((m) => m.id)));
  const weighted = method !== "equal" && method !== "selected";
  const basisLabel = method === "consumption" ? "Quantity" : method === "percentage" ? "Percent" : "Amount in ₹";
  return (
    <>
      <label className="field">Split method
        <select name="method" value={method} onChange={(e) => setMethod(e.target.value as SplitMethod)}>
          {Object.entries(splitMethods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </label>
      <fieldset className="rounded-lg border border-[var(--line)] px-3 pb-3">
        <legend className="px-1 text-sm font-semibold">Roommates sharing this cost</legend>
        {members.map((member) => {
          const included = participants.has(member.id);
          const initialBasis = initialShares?.[member.id];
          return (
            <div key={member.id} className="flex flex-wrap items-center justify-between gap-2 py-1 text-sm">
              <label className="flex items-center gap-2">
                <input type="checkbox" name="beneficiary" value={member.id} checked={included} onChange={(e) => {
                  const next = new Set(participants);
                  if (e.target.checked) next.add(member.id);
                  else next.delete(member.id);
                  setParticipants(next);
                }} />
                {member.name}
              </label>
              {weighted && included && (
                <label className="field w-28" key={method}>{basisLabel} <span className="sr-only">for {member.name}</span>
                  <input type="number" name={`basis-${member.id}`} min={method === "consumption" ? "0.001" : "0"}
                    step={method === "consumption" ? "0.001" : "0.01"} required
                    defaultValue={method === initialMethod && initialBasis !== undefined ? amountInput(initialBasis, method === "consumption" ? 3 : 2) : undefined} />
                </label>
              )}
            </div>
          );
        })}
      </fieldset>
    </>
  );
}
