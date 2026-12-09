type Option = { value: string; label: string };

/** A short either/or choice shown as tappable pills instead of a dropdown. */
export function Choice({ name, label, options, value, defaultValue, onChange }: {
  name: string; label: string; options: Option[]; value?: string; defaultValue?: string; onChange?: (value: string) => void;
}) {
  const controlled = value !== undefined;
  return (
    <fieldset className="field">
      <legend className="mb-1">{label}</legend>
      <div className="choice">
        {options.map((option) => (
          <label key={option.value}>
            <input type="radio" name={name} value={option.value} onChange={() => onChange?.(option.value)}
              {...(controlled ? { checked: value === option.value } : { defaultChecked: (defaultValue ?? options[0].value) === option.value })} />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
