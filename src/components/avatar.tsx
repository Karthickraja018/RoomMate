const tints = ["#fde7a6", "#cfe8da", "#d3e2f2", "#f7d3ca", "#e3d8f0", "#dfe7b5"];

function hash(value: string) {
  let sum = 0;
  for (const char of value) sum = (sum * 31 + char.codePointAt(0)!) >>> 0;
  return sum;
}

/** A coloured initial. The same person always gets the same colour, so rows are quick to scan. */
export function Avatar({ name, id, size = 36 }: { name: string; id?: string; size?: number }) {
  const initial = Array.from(name.trim())[0]?.toUpperCase() ?? "?";
  return (
    <span className="avatar" aria-hidden="true"
      style={{ width: size, height: size, fontSize: size * 0.42, background: tints[hash(id ?? name) % tints.length] }}>
      {initial}
    </span>
  );
}
