export function propertyInitials(name: string) {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((w) => !/^(the|at|of|and|hoa|a)$/i.test(w));
  return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] || name.trim()).slice(0, 2)).toUpperCase();
}

export function propertyColor(id: string) {
  let hash = 0;
  for (const ch of id) hash = (Math.imul(31, hash) + ch.charCodeAt(0)) >>> 0;
  return `var(--prop-${(hash % 8) + 1})`;
}

export function PropertyBadge({
  id,
  name,
  size = 30,
}: {
  id: string;
  name: string;
  size?: 20 | 30 | 38 | 46;
}) {
  return (
    <span
      aria-hidden="true"
      className="d-badge"
      style={{ background: propertyColor(id), width: size, height: size, fontSize: Math.round(size * 0.4) }}
    >
      {propertyInitials(name)}
    </span>
  );
}
