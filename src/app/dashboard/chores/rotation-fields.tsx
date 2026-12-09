"use client";

import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { useState } from "react";

export type Roommate = { id: string; name: string };

/** Lets an administrator pick who takes a recurring chore and in what order. */
export function RotationFields({ roommates, initial, frequency }: { roommates: Roommate[]; initial: string[]; frequency: string }) {
  const [order, setOrder] = useState(() => initial.filter((id) => roommates.some((roommate) => roommate.id === id)));
  const name = (id: string) => roommates.find((roommate) => roommate.id === id)?.name ?? "Roommate";
  const waiting = roommates.filter((roommate) => !order.includes(roommate.id));
  const unit = frequency === "weekly" ? "week" : "day";

  function move(index: number, by: number) {
    const next = [...order];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    setOrder(next);
  }

  return (
    <fieldset className="field">
      <legend className="mb-1">Who takes turns</legend>
      <p className="hint mb-2">
        {order.length
          ? `The first person takes the first ${unit}, the next takes the following ${unit}, and then it repeats. If someone is busy, the next in line covers.`
          : `No fixed order. Turns are shared out automatically, a different roommate each ${unit}. Add roommates below to set the order yourself.`}
      </p>
      <ol className="rotation">
        {order.map((id, index) => (
          <li key={id}>
            <input type="hidden" name="rotation" value={id} />
            <span className="rotation-number" aria-hidden="true">{index + 1}</span>
            <span className="grow font-semibold">{name(id)}</span>
            <button type="button" className="icon-btn" aria-label={`Move ${name(id)} earlier`} disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp size={18} aria-hidden="true" /></button>
            <button type="button" className="icon-btn" aria-label={`Move ${name(id)} later`} disabled={index === order.length - 1} onClick={() => move(index, 1)}><ArrowDown size={18} aria-hidden="true" /></button>
            <button type="button" className="icon-btn" aria-label={`Remove ${name(id)} from the order`} onClick={() => setOrder(order.filter((other) => other !== id))}><X size={18} aria-hidden="true" /></button>
          </li>
        ))}
        {waiting.map((roommate) => (
          <li key={roommate.id} className="rotation-waiting">
            <span className="rotation-number" aria-hidden="true">–</span>
            <span className="grow">{roommate.name}</span>
            <button type="button" className="button button-secondary button-small" onClick={() => setOrder([...order, roommate.id])}>
              <Plus size={16} aria-hidden="true" />Add
            </button>
          </li>
        ))}
      </ol>
    </fieldset>
  );
}
