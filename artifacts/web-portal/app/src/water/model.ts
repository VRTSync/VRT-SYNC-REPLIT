/** Water used, by meter and month. The server spreads each bill over the days it covers. */
export type Use = { gallons: number; /** Dollars. Null when a bill had no cost, or for someone who does not see costs. */ cost: number | null; /** Every day of the month is on a bill. */ full: boolean };
export type Meter = { id: string; name: string; number: string; unit: Unit; months: Record<string, Use> };
export type Note = { meterId: string; month: string; text: string | null; work: { id: string | null; number: number | null; open: boolean } | null };
export type Bill = { id: string; meterId: string; from: string; to: string; gallons: number; cost: number | null; source: string };
export type Water = { today: string; can: { edit: boolean; work: boolean; cost: boolean }; meters: Meter[]; notes: Note[]; bills: Bill[] };
export type Unit = "gal" | "kgal" | "ccf";
export const UNITS: Record<Unit, { label: string; gallons: number }> = {
  gal: { label: "Gallons", gallons: 1 },
  kgal: { label: "1,000 gallons", gallons: 1000 },
  ccf: { label: "CCF", gallons: 748.052 },
};

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const key = (year: number, m: number) => `${year}-${String(m + 1).padStart(2, "0")}`;
export const whole = (n: number) => Math.round(n).toLocaleString("en-US");
/** 1,240,000 reads "1.24 million". Smaller numbers stay whole. */
export const big = (n: number) => (n >= 999500 ? `${(n / 1e6).toFixed(n >= 9.995e6 ? 1 : 2).replace(/\.?0+$/, "")} million` : whole(n));
export const tick = (n: number) => (n >= 1e6 ? n / 1e6 + "M" : n >= 1000 ? n / 1000 + "K" : String(n));
export const change = (now: number, before: number) => (before > 0 ? Math.round((now / before - 1) * 100) : null);
export const words = (pct: number) => (pct === 0 ? "the same as" : `${Math.abs(pct)}% ${pct > 0 ? "more" : "less"} than`);

export const money = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
/** The graph can count either one. */
export type Count = "gallons" | "cost";
export const say = (n: number, by: Count) => (by === "cost" ? money(n) : whole(n));

/** One month for some meters together. Missing when no meter has a bill for it. */
export function month(meters: Meter[], k: string): Use | undefined {
  const got = meters.map((m) => m.months[k]).filter(Boolean);
  if (!got.length) return;
  return { gallons: got.reduce((n, u) => n + u.gallons, 0), cost: got.some((u) => u.cost === null) ? null : got.reduce((n, u) => n + u.cost!, 0), full: got.length === meters.length && got.every((u) => u.full) };
}
export const years = (meters: Meter[]) => [...new Set(meters.flatMap((m) => Object.keys(m.months).map((k) => Number(k.slice(0, 4)))))].sort((a, b) => b - a);
/** Two years side by side, counting only the months both have in full. Anything else would not be a fair comparison. */
export function compare(meters: Meter[], year: number, by: Count = "gallons") {
  let now = 0,
    before = 0,
    n = 0,
    last = -1;
  for (let m = 0; m < 12; m++) {
    const a = month(meters, key(year, m)),
      b = month(meters, key(year - 1, m));
    if (!a?.full || !b?.full || a[by] === null || b[by] === null) continue;
    now += a[by];
    before += b[by];
    n++;
    last = m;
  }
  return { now, before, months: n, last, pct: n ? change(now, before) : null };
}
/** A round number for the top of the graph, and the lines under it. */
export function scale(max: number) {
  if (max <= 0) return { top: 1, lines: [0] };
  const raw = max / 4,
    p = 10 ** Math.floor(Math.log10(raw)),
    step = [1, 2, 2.5, 5, 10].find((x) => x * p >= raw)! * p,
    n = Math.ceil(max / step);
  return { top: step * n, lines: Array.from({ length: n + 1 }, (_, i) => i * step) };
}
export type Flag = { meter: Meter; year: number; m: number; month: string; now: number; before: number; pct: number | null; /** About what the extra water cost. */ extra: number | null; note?: Note };
/** Unusual: at least 20% more than the same month last year, and at least 10,000 gallons more. */
export const FLAG = { pct: 20, gallons: 10000 };
export function flags(w: Water, year?: number): Flag[] {
  const out: Flag[] = [];
  for (const meter of w.meters)
    for (const [k, u] of Object.entries(meter.months)) {
      const y = Number(k.slice(0, 4)),
        m = Number(k.slice(5)) - 1,
        b = meter.months[key(y - 1, m)];
      if ((year && y !== year) || !u.full || !b?.full || u.gallons - b.gallons < FLAG.gallons) continue;
      const pct = change(u.gallons, b.gallons);
      if (pct !== null && pct < FLAG.pct) continue;
      out.push({ meter, year: y, m, month: k, now: u.gallons, before: b.gallons, pct, extra: u.cost !== null && u.gallons ? (u.cost * (u.gallons - b.gallons)) / u.gallons : null, note: w.notes.find((n) => n.meterId === meter.id && n.month === k) });
    }
  return out.sort((a, b) => b.month.localeCompare(a.month) || b.now - b.before - (a.now - a.before));
}
export const settled = (f: Flag) => !!f.note && (!!f.note.text || (!!f.note.work && !f.note.work.open));

/** What 1,000 gallons cost over the months both years have. A higher water bill can be the price, not the water. */
export function price(meters: Meter[], year: number) {
  let g = 0, c = 0, g0 = 0, c0 = 0;
  for (let m = 0; m < 12; m++) {
    const a = month(meters, key(year, m)),
      b = month(meters, key(year - 1, m));
    if (!a?.full || !b?.full || a.cost === null || b.cost === null) continue;
    g += a.gallons; c += a.cost; g0 += b.gallons; c0 += b.cost;
  }
  return g > 0 && g0 > 0 ? { now: (c / g) * 1000, before: (c0 / g0) * 1000 } : null;
}

/* ── Adding bills ── */
export type Row = { id: number; meter: string; from: string; to: string; amount: string; cost: string; source: "Pasted" | "Typed" };
const day = (s: string) => {
  const m = /^\s*(\d{4})-(\d{1,2})-(\d{1,2})\s*$/.exec(s) ?? undefined,
    u = /^\s*(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})\s*$/.exec(s);
  const [y, mo, d] = m ? [m[1], m[2], m[3]] : u ? [u[3].length === 2 ? "20" + u[3] : u[3], u[1], u[2]] : [];
  if (!y) return "";
  const iso = `${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`,
    t = Date.parse(iso + "T12:00:00Z");
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === iso ? iso : "";
};
const digits = (s = "") => s.replace(/[^\d.]/g, "");
/** Lines copied from a spreadsheet or an AI tool: meter, from, to, amount, cost. Tabs or commas, headings skipped. */
export function pasted(text: string): Omit<Row, "id">[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const c = (line.includes("\t") ? line.split("\t") : line.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)).map((x) => x.trim().replace(/^"|"$/g, ""));
    if (c.length < 4 || (!day(c[1]) && !/\d/.test(c[3]))) return [];
    return [{ meter: c[0], from: day(c[1]), to: day(c[2]), amount: digits(c[3]), cost: digits(c[4]), source: "Pasted" as const }];
  });
}
export const find = (meters: Meter[], text: string) => {
  const t = text.trim().toLowerCase();
  return meters.find((m) => m.number.toLowerCase() === t || m.name.toLowerCase() === t);
};
/** What staff paste into an AI tool along with the bills. The answer pastes straight back in. */
export const PROMPT = `Read the attached water bills. For every meter on every bill, reply with one line:
meter number, first day of the billing period, last day of the billing period, amount of water used, total cost
Use commas between the five parts. Write dates as YYYY-MM-DD. Write the amount and the cost as plain numbers, with no units, no dollar signs and no commas inside them. If a bill has one total for several meters, leave the cost empty on all of them.
Reply with the lines only, no headings and no other words. If you can't read a number, leave it empty. Do not guess.`;
/** The unit is wrong far more often than the meter: ten times its busiest bill, per day, is worth a second look. */
export function odd(r: Row, w: Water, unit: Unit) {
  const m = find(w.meters, r.meter),
    days = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 864e5 + 1;
  if (!m || !r.from || !r.to || r.to < r.from || !Number(r.amount)) return false;
  const most = Math.max(0, ...w.bills.filter((b) => b.meterId === m.id).map((b) => b.gallons / days(b.from, b.to)));
  return most > 0 && (Number(r.amount) * UNITS[unit].gallons) / days(r.from, r.to) > most * 10;
}
/** What is wrong with one line, in words. Empty when it can be saved. */
export function problem(r: Row, w: Water, all: Row[]) {
  if (!r.meter.trim()) return "Which meter?";
  if (!r.from || !r.to) return "Add both dates";
  if (r.to < r.from) return "The end is before the start";
  if (r.to > w.today) return "That date hasn't come yet";
  if (r.from < "2000-01-01" || Date.parse(r.to) - Date.parse(r.from) > 400 * 864e5) return "Check the dates";
  if (!(Number(r.amount) >= 0) || r.amount === "") return "Add the amount";
  if (r.cost !== "" && !(Number(r.cost) >= 0)) return "Check the cost";
  const m = find(w.meters, r.meter),
    same = (x: { from: string; to: string }) => (x.from < r.to && x.to > r.from) || (x.from === r.from && x.to === r.to);
  if (m && w.bills.some((b) => b.meterId === m.id && same(b))) return "These dates are already on a saved bill";
  const who = (text: string) => find(w.meters, text)?.id ?? text.trim().toLowerCase();
  if (all.some((x) => x.id !== r.id && who(x.meter) === who(r.meter) && x.from && x.to && same(x))) return "Two lines cover the same dates";
  return "";
}
