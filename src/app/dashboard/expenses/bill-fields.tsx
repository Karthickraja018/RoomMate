import { amountInput, expenseCategories } from "@/lib/finance";

export type Bill = {
  id: string; name: string; category: string; amount_paise: number | null; payer_id: string;
  due_day: number; member_ids: string[]; active: boolean;
};
type Person = { id: string; name: string; active: boolean };

export function BillFields({ bill, members, viewer, categories = expenseCategories }: {
  bill?: Bill; members: Person[]; viewer: string; categories?: string[];
}) {
  const people = members.filter((member) => member.active);
  const options = bill && !categories.includes(bill.category) ? [...categories, bill.category] : categories;
  return (
    <>
      <label className="field">Bill<input name="name" required minLength={2} maxLength={100} defaultValue={bill?.name} placeholder="Rent, wifi, electricity…" /></label>
      <div className="form-grid">
        <label className="field">Amount in ₹
          <input name="amount" type="number" inputMode="decimal" min="0.01" step="0.01" defaultValue={bill?.amount_paise ? amountInput(bill.amount_paise) : undefined} />
        </label>
        <label className="field">Due on day
          <select name="day" defaultValue={bill?.due_day ?? 1}>{Array.from({ length: 28 }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}</select>
        </label>
      </div>
      <p className="hint -mt-1">Leave the amount empty if it changes every month, like electricity. The person who pays gets a reminder to add it.</p>
      <label className="field">Paid by
        <select name="payer" defaultValue={bill?.payer_id ?? viewer}>
          {people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
        </select>
      </label>
      <fieldset className="fieldset">
        <legend>Shared by</legend>
        <label className="check"><input type="checkbox" name="everyone" defaultChecked={bill ? bill.member_ids.length === 0 : true} /> Everyone in the household, including people who join later</label>
        <p className="hint">Untick this to choose specific people below.</p>
        {people.map((person) => (
          <label className="check" key={person.id}>
            <input type="checkbox" name="member" value={person.id} defaultChecked={bill ? bill.member_ids.includes(person.id) : false} /> {person.name}
          </label>
        ))}
      </fieldset>
      <details className="more disclosure">
        <summary>More options</summary>
        <div className="more-body">
          <label className="field">Category
            <select name="category" defaultValue={bill?.category ?? "Rent"}>{options.map((category) => <option key={category} value={category}>{category}</option>)}</select>
          </label>
          <label className="check"><input type="checkbox" name="active" defaultChecked={bill?.active ?? true} /> Keep creating this bill every month</label>
        </div>
      </details>
    </>
  );
}
