"use client";

import { Plus, X } from "lucide-react";
import { useState } from "react";
import { units } from "@/app/dashboard/groceries/item-fields";

/** Rows for the groceries a meal needs. Blank rows are ignored. */
export function CookGroceryFields() {
  const [rows, setRows] = useState([0, 1, 2]);
  const [next, setNext] = useState(3);

  return (
    <fieldset className="fieldset">
      <legend>What do you need to buy?</legend>
      {rows.map((key, index) => (
        <div key={key} className="grid grid-cols-[1fr_5rem_6rem_auto] items-end gap-2 py-1">
          <label className="field">{index === 0 ? "Item" : <span className="sr-only">Item</span>}
            <input name="name" maxLength={100} placeholder="Onions, paneer…" />
          </label>
          <label className="field">{index === 0 ? "Qty" : <span className="sr-only">Quantity</span>}
            <input name="quantity" type="number" inputMode="decimal" step="0.001" min="0.001" defaultValue={1} />
          </label>
          <label className="field">{index === 0 ? "Unit" : <span className="sr-only">Unit</span>}
            <select name="unit" defaultValue="piece">{units.map((unit) => <option key={unit} value={unit}>{unit}</option>)}</select>
          </label>
          <button type="button" className="icon-btn" aria-label="Remove this row" disabled={rows.length === 1}
            onClick={() => setRows(rows.filter((row) => row !== key))}><X size={18} aria-hidden="true" /></button>
        </div>
      ))}
      {rows.length < 15 && (
        <button type="button" className="button button-secondary button-small mt-2" onClick={() => { setRows([...rows, next]); setNext(next + 1); }}>
          <Plus size={16} aria-hidden="true" />Add another item
        </button>
      )}
    </fieldset>
  );
}
