import { starterZones } from "@/lib/households";

export function TimeZone({ value = "Asia/Kolkata", id }: { value?: string; id: string }) {
  return (
    <label className="field">
      Time zone
      <input name="timezone" list={id} defaultValue={value} maxLength={80} required />
      <datalist id={id}>{starterZones.map((zone) => <option key={zone} value={zone} />)}</datalist>
    </label>
  );
}
