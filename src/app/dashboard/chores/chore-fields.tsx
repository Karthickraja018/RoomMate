"use client";

import { useState } from "react";
import { Choice } from "@/components/choice";
import { RotationFields, type Roommate } from "./rotation-fields";

type TemplateFields = {
  name: string;
  description: string;
  category: string;
  priority: string;
  effort_points: number;
  evidence_required: boolean;
  recurrence: string;
  weekday: number | null;
  days?: number[] | null;
  due_time: string;
  starts_on: string;
  active: boolean;
};

const dayLetters = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const categories = ["Cooking", "Kitchen", "Cleaning", "Waste", "Groceries", "Maintenance", "Other"];
const effort = [{ value: "1", label: "Light" }, { value: "2", label: "Normal" }, { value: "3", label: "Heavy" }];

export function ChoreFields({ today, recurring, template, roommates, order = [] }: {
  today: string; recurring?: boolean; template?: TemplateFields;
  /** Given to administrators so they can pick an assignee or a rotation order. */
  roommates?: Roommate[]; order?: string[];
}) {
  const [frequency, setFrequency] = useState(template?.recurrence ?? "daily");
  const [days, setDays] = useState<number[]>(template?.days?.length ? template.days : [1, 2, 3, 4, 5, 6, 7]);
  const points = String(template?.effort_points ?? 2);
  const effortOptions = effort.some((option) => option.value === points) ? effort : [...effort, { value: points, label: `${points} pts` }];
  const categoryOptions = template && !categories.includes(template.category) ? [...categories, template.category] : categories;

  return (
    <>
      <label className="field">Chore name<input name="name" defaultValue={template?.name} required minLength={2} maxLength={100} placeholder="Wash the dishes" /></label>
      {recurring && (
        <>
          <Choice name="recurrence" label="Repeats" value={frequency} onChange={setFrequency}
            options={[{ value: "daily", label: "Every day" }, { value: "weekly", label: "Every week" }]} />
          {frequency === "daily" && (
            <fieldset className="field">
              <legend className="mb-1">On these days</legend>
              <div className="choice">
                {dayLetters.map((label, index) => {
                  const day = index + 1;
                  return (
                    <label key={label}>
                      <input type="checkbox" name="days" value={day} checked={days.includes(day)}
                        onChange={(event) => setDays((current) => event.target.checked ? [...current, day] : current.filter((other) => other !== day))} />
                      <span>{label}</span>
                    </label>
                  );
                })}
              </div>
              {days.length === 0 && <p className="hint mt-1">Pick at least one day.</p>}
            </fieldset>
          )}
          {!roommates && <p className="hint -mt-1">{frequency === "daily"
            ? "Each day goes to a different roommate, taking turns."
            : "Each week goes to a different roommate, taking turns."}</p>}
        </>
      )}
      <div className="form-grid">
        {!recurring && <label className="field">Date<input name="date" type="date" defaultValue={today} required /></label>}
        {recurring && frequency === "weekly" && (
          <label className="field">Day
            <select name="weekday" defaultValue={template?.weekday ?? 1}>
              {weekdays.map((day, index) => <option key={day} value={index + 1}>{day}</option>)}
            </select>
          </label>
        )}
        <label className="field">Due by<input name="time" type="time" defaultValue={template?.due_time.slice(0, 5) ?? "19:00"} required /></label>
      </div>
      {recurring && roommates && <RotationFields roommates={roommates} initial={order} frequency={frequency} />}
      {!recurring && roommates && (
        <label className="field">Assign to
          <select name="assignee" defaultValue="">
            <option value="">Choose automatically</option>
            {roommates.map((roommate) => <option key={roommate.id} value={roommate.id}>{roommate.name}</option>)}
          </select>
        </label>
      )}
      <Choice name="points" label="Effort" options={effortOptions} defaultValue={points} />
      <details className="more disclosure" open={Boolean(template?.description || template?.evidence_required)}>
        <summary>More options</summary>
        <div className="more-body">
          <label className="field">Category
            <select name="category" defaultValue={template?.category ?? "Other"}>
              {categoryOptions.map((category) => <option key={category} value={category}>{category}</option>)}
            </select>
          </label>
          <label className="field">Priority
            <select name="priority" defaultValue={template?.priority ?? "normal"}>
              <option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option>
            </select>
          </label>
          {recurring && <label className="field">Starts on<input name="date" type="date" defaultValue={template?.starts_on ?? today} required /></label>}
          <label className="field">Notes<textarea name="description" defaultValue={template?.description} maxLength={1000} rows={2} /></label>
          <label className="check"><input name="evidence" type="checkbox" defaultChecked={template?.evidence_required} /> Require a completion photo</label>
          {recurring && <label className="check"><input name="active" type="checkbox" defaultChecked={template?.active ?? true} /> Keep creating this chore</label>}
        </div>
      </details>
    </>
  );
}
