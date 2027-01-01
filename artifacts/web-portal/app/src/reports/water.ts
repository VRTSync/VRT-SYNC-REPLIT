import { compare, flags, key, month, MONTHS, settled, years, type Meter, type Water } from "../water/model";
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
