import { amountInput } from "@/lib/finance";

const categories = ["Vegetables", "Fruits", "Rice and grains", "Dairy products", "Cooking essentials",
  "Snacks", "Cleaning products", "Personal and household supplies", "Other"];
export type GroceryItem = {
  id: string; name: string; category: string; quantity: number; unit: string;
  urgent: boolean; notes: string; estimate_paise: number | null; state: string;
};

export function ItemFields({ item, focus }: { item?: GroceryItem; focus?: boolean }) {
  const categoriesId = `categories-${item?.id ?? "new"}`;
  return (
    <>
      <label className="field">Item<input name="name" required minLength={2} maxLength={100} defaultValue={item?.name} autoFocus={focus} placeholder="Milk, onions, dish soap…" /></label>
      <div className="grid grid-cols-2 gap-3">
        <label className="field">Quantity<input name="quantity" type="number" inputMode="decimal" step="0.001" min="0.001" required defaultValue={item?.quantity ?? 1} /></label>
        <label className="field">Unit<input name="unit" maxLength={24} required defaultValue={item?.unit ?? "piece"} /></label>
      </div>
      <label className="field">Category
        <input name="category" list={categoriesId} minLength={2} maxLength={60} required defaultValue={item?.category ?? "Other"} />
        <datalist id={categoriesId}>{categories.map((category) => <option value={category} key={category} />)}</datalist>
      </label>
      <label className="check"><input type="checkbox" name="urgent" defaultChecked={item?.urgent} /> Urgent, we need this soon</label>
      <details className="disclosure disclosure-quiet" open={Boolean(item?.notes || item?.estimate_paise != null)}>
        <summary>Estimate and notes</summary>
        <div className="disclosure-body grid gap-3">
          <label className="field">Estimated total in ₹
            <input name="estimate" type="number" inputMode="decimal" min="0" step="0.01" defaultValue={item?.estimate_paise != null ? amountInput(item.estimate_paise) : undefined} />
          </label>
          <label className="field">Notes<textarea name="notes" rows={2} maxLength={350} defaultValue={item?.notes} /></label>
        </div>
      </details>
    </>
  );
}
