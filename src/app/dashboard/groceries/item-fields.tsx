import { amountInput } from "@/lib/finance";

const categories = ["Vegetables", "Fruits", "Rice and grains", "Dairy products", "Cooking essentials",
  "Snacks", "Cleaning products", "Personal and household supplies", "Other"];
export type GroceryItem = {
  id: string; name: string; category: string; quantity: number; unit: string;
  urgent: boolean; notes: string; estimate_paise: number | null; state: string;
};

export function ItemFields({ item }: { item?: GroceryItem }) {
  const categoriesId = `categories-${item?.id ?? "new"}`;
  return (
    <>
      <label className="field">Item<input name="name" required minLength={2} maxLength={100} defaultValue={item?.name} /></label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="field">Category
          <input name="category" list={categoriesId} minLength={2} maxLength={60} required defaultValue={item?.category} />
          <datalist id={categoriesId}>{categories.map((category) => <option value={category} key={category} />)}</datalist>
        </label>
        <label className="field">Quantity<input name="quantity" type="number" step="0.001" min="0.001" required defaultValue={item?.quantity ?? 1} /></label>
        <label className="field">Unit<input name="unit" maxLength={24} required defaultValue={item?.unit ?? "piece"} /></label>
        <label className="field">Estimated total in ₹
          <input name="estimate" type="number" min="0" step="0.01" defaultValue={item?.estimate_paise != null ? amountInput(item.estimate_paise) : undefined} />
        </label>
      </div>
      <label className="field">Notes<textarea name="notes" rows={2} maxLength={350} defaultValue={item?.notes} /></label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="urgent" defaultChecked={item?.urgent} /> Urgent</label>
    </>
  );
}
