import { SplitFields } from "@/components/split-fields";
import { amountInput, expenseCategories, type LedgerMember, type SplitMethod } from "@/lib/finance";

type Expense = {
  description: string;
  category: string;
  total_paise: number;
  payer_id: string;
  purchased_on: string;
  split_method: SplitMethod;
};

export function ExpenseFields({ members, viewer, date, expense, shares, linkedTrip, categories = expenseCategories }: {
  formId?: string; members: LedgerMember[]; viewer: string; date: string;
  expense?: Expense; shares?: Record<string, number>; linkedTrip?: boolean; categories?: string[];
}) {
  const categoryOptions = expense && !categories.includes(expense.category) ? [...categories, expense.category] : categories;
  return (
    <>
      <label className="field">What was it for?<input name="description" minLength={2} maxLength={150} required defaultValue={expense?.description} placeholder="Electricity bill" /></label>
      <div className="form-grid">
        <label className="field">Amount in ₹
          <input name="amount" type="number" inputMode="decimal" min="0.01" step="0.01" required readOnly={linkedTrip}
            defaultValue={expense ? amountInput(expense.total_paise) : undefined} />
        </label>
        <label className="field">Paid by
          <select name="payer" defaultValue={expense?.payer_id ?? viewer} required disabled={linkedTrip}>
            {members.filter((member) => member.active || member.id === expense?.payer_id).map((member) => (
              <option value={member.id} key={member.id}>{member.name}{member.id === viewer ? " (you)" : ""}</option>
            ))}
          </select>
        </label>
      </div>
      {linkedTrip && <input type="hidden" name="payer" value={expense?.payer_id} />}
      <label className="field">Category
        <select name="category" defaultValue={expense?.category ?? categoryOptions[0]} required>
          {categoryOptions.map((category) => <option key={category} value={category}>{category}</option>)}
        </select>
      </label>
      <details className="more disclosure" open={Boolean(expense && expense.split_method !== "equal")}>
        <summary>Date, split and receipt</summary>
        <div className="more-body">
          <label className="field">Date<input name="date" type="date" defaultValue={expense?.purchased_on ?? date} required readOnly={linkedTrip} /></label>
          <SplitFields members={members.filter((member) => member.active || shares?.[member.id] !== undefined)}
            initialMethod={expense?.split_method} initialShares={shares} />
          <label className="field">Receipt<input name="receipt" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" /></label>
        </div>
      </details>
    </>
  );
}
