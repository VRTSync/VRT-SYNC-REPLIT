import { compare, flags, key, month, MONTHS, settled, years, type Flag, type Meter, type Water } from "../water/model";
/** Every meter added into one, for the latest year on file. */
export function together(w: Water) {
  const year = years(w.meters)[0];
  if (!year) return;
  const months: Meter["months"] = {};
  for (const y of [year, year - 1])
    MONTHS.forEach((_, m) => {
      const u = month(w.meters, key(y, m));
      if (u) months[key(y, m)] = u;
    });
  const meter: Meter = { id: "all", name: "Whole property", number: "", unit: "gal", months };
  return {
    year, meter,
    total: MONTHS.reduce((n, _, m) => n + (months[key(year, m)]?.gallons ?? 0), 0),
    c: compare(w.meters, year),
    look: flags(w, year).filter((f) => !settled(f)),
  };
}
/**
 * Unusual months for the Dashboard, newest first. Only the last three months with bills, even across New Year,
 * and not once a work order is checking it. The Water page keeps the rest.
 */
export function recent(w: Water): Flag[] {
  const at = (k: string) => Number(k.slice(0, 4)) * 12 + Number(k.slice(5)),
    last = Math.max(0, ...w.meters.flatMap((m) => Object.entries(m.months).flatMap(([k, u]) => (u.full ? at(k) : [])))),
    year = years(w.meters)[0];
  return year ? [...flags(w, year), ...flags(w, year - 1)].filter((f) => !settled(f) && !f.note?.work && at(f.month) > last - 3).sort((a, b) => b.month.localeCompare(a.month) || b.now - b.before - (a.now - a.before)) : [];
}
