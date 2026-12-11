import { amountInput } from "@/lib/finance";

const categories = ["Vegetables", "Fruits", "Rice and grains", "Dairy products", "Cooking essentials",
  "Snacks", "Cleaning products", "Personal and household supplies", "Other"];
export const units = ["piece", "kg", "g", "litre", "ml", "packet", "dozen", "bottle", "box"];
export type GroceryItem = {
  id: string; name: string; category: string; quantity: number; unit: string;
  urgent: boolean; notes: string; estimate_paise: number | null; state: string; created_by?: string;
  requested_for_task?: string | null; picked_at?: string | null; picked_quantity?: number | null; picked_price_paise?: number | null;
};

export function ItemFields({ item, focus, showCosts }: { item?: GroceryItem; focus?: boolean; showCosts: boolean }) {
  const unitOptions = item && !units.includes(item.unit) ? [...units, item.unit] : units;
  const categoryOptions = item && !categories.includes(item.category) ? [...categories, item.category] : categories;
  return (
    <>
      <label className="field">Item<input name="name" required minLength={2} maxLength={100} defaultValue={item?.name} autoFocus={focus} placeholder="Milk, onions, dish soap…" /></label>
      <div className="grid grid-cols-2 gap-3">
        <label className="field">Quantity<input name="quantity" type="number" inputMode="decimal" step="0.001" min="0.001" required defaultValue={item?.quantity ?? 1} /></label>
        <label className="field">Unit
          <select name="unit" defaultValue={item?.unit ?? "piece"}>{unitOptions.map((unit) => <option key={unit} value={unit}>{unit}</option>)}</select>
        </label>
      </div>
      <label className="check"><input type="checkbox" name="urgent" defaultChecked={item?.urgent} /> Urgent, we need this soon</label>
      <details className="more disclosure" open={Boolean(item?.notes || (showCosts && item?.estimate_paise != null))}>
        <summary>More options</summary>
        <div className="more-body">
          <label className="field">Category
            <select name="category" defaultValue={item?.category ?? "Other"}>{categoryOptions.map((category) => <option key={category} value={category}>{category}</option>)}</select>
          </label>
          {showCosts && <label className="field">Estimated cost in ₹
            <input name="estimate" type="number" inputMode="decimal" min="0" step="0.01" defaultValue={item?.estimate_paise != null ? amountInput(item.estimate_paise) : undefined} />
          </label>}
          <label className="field">Notes<textarea name="notes" rows={2} maxLength={350} defaultValue={item?.notes} /></label>
        </div>
      </details>
    </>
  );
}
