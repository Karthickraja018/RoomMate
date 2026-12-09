"use client";

import { useId, useState } from "react";

type TemplateFields = {
  name: string;
  description: string;
  category: string;
  priority: string;
  effort_points: number;
  evidence_required: boolean;
  recurrence: string;
  weekday: number | null;
  due_time: string;
  starts_on: string;
  active: boolean;
};

const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const categories = ["Cooking", "Kitchen", "Cleaning", "Waste", "Groceries", "Maintenance", "Other"];

export function ChoreFields({ today, recurring, template }: { today: string; recurring?: boolean; template?: TemplateFields }) {
  const [frequency, setFrequency] = useState(template?.recurrence ?? "daily");
  const listId = useId();

  return (
    <>
      <label className="field">Chore name<input name="name" defaultValue={template?.name} required minLength={2} maxLength={100} /></label>
      <label className="field">Description <textarea name="description" defaultValue={template?.description} maxLength={1000} rows={2} /></label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="field">Category
          <input name="category" list={listId} defaultValue={template?.category} required minLength={2} maxLength={50} />
          <datalist id={listId}>{categories.map((category) => <option value={category} key={category} />)}</datalist>
        </label>
        <label className="field">Priority
          <select name="priority" defaultValue={template?.priority ?? "normal"}>
            <option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option>
          </select>
        </label>
        <label className="field">{recurring ? "Starts on" : "Chore date"}
          <input name="date" type="date" defaultValue={template?.starts_on ?? today} required />
        </label>
        <label className="field">Due time
          <input name="time" type="time" defaultValue={template?.due_time.slice(0, 5) ?? "19:00"} required />
        </label>
        <label className="field">Effort points
          <input name="points" type="number" min={1} max={100} defaultValue={template?.effort_points ?? 2} required />
        </label>
        {recurring && (
          <label className="field">Repeats
            <select name="recurrence" value={frequency} onChange={(event) => setFrequency(event.target.value)}>
              <option value="daily">Daily</option><option value="weekly">Weekly</option>
            </select>
          </label>
        )}
        {recurring && (
          <label className={frequency === "weekly" ? "field" : "hidden"}>
            Day of the week
            <select name="weekday" defaultValue={template?.weekday ?? 1}>
              {weekdays.map((day, index) => <option key={day} value={index + 1}>{day}</option>)}
            </select>
          </label>
        )}
      </div>
      <label className="flex items-center gap-2 text-sm"><input name="evidence" type="checkbox" defaultChecked={template?.evidence_required} /> Require a completion photo</label>
      {recurring && <label className="flex items-center gap-2 text-sm"><input name="active" type="checkbox" defaultChecked={template?.active ?? true} /> Generate chores from this schedule</label>}
    </>
  );
}
