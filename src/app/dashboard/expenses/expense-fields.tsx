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

export function ExpenseFields({ formId, members, viewer, date, expense, shares, linkedTrip, categories = expenseCategories }: {
  formId: string; members: LedgerMember[]; viewer: string; date: string;
  expense?: Expense; shares?: Record<string, number>; linkedTrip?: boolean; categories?: string[];
}) {
  return (
    <>
      <label className="field">Description<input name="description" minLength={2} maxLength={150} required defaultValue={expense?.description} /></label>
      <div className="form-grid">
        <label className="field">Category
          <input name="category" list={formId} minLength={2} maxLength={60} required defaultValue={expense?.category} />
          <datalist id={formId}>{categories.map((category) => <option key={category} value={category} />)}</datalist>
        </label>
        <label className="field">Total in ₹
          <input name="amount" type="number" inputMode="decimal" min="0.01" step="0.01" required readOnly={linkedTrip}
            defaultValue={expense ? amountInput(expense.total_paise) : undefined} />
        </label>
        <label className="field">Purchase date
          <input name="date" type="date" defaultValue={expense?.purchased_on ?? date} required readOnly={linkedTrip} />
        </label>
        <label className="field">Paid by
          <select name="payer" defaultValue={expense?.payer_id ?? viewer} required disabled={linkedTrip}>
            {members.filter((member) => member.active || member.id === expense?.payer_id).map((member) => (
              <option value={member.id} key={member.id}>{member.name}</option>
            ))}
          </select>
        </label>
        {linkedTrip && <input type="hidden" name="payer" value={expense?.payer_id} />}
      </div>
      <SplitFields members={members.filter((member) => member.active || shares?.[member.id] !== undefined)}
        initialMethod={expense?.split_method} initialShares={shares} />
      <label className="field">Receipt (optional)<input name="receipt" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" /></label>
    </>
  );
}
