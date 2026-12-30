/* Pure date and layout helpers. Dates are YYYY-MM-DD strings; all math in UTC. */
import { CATEGORY_LABELS, WORK_CATEGORIES } from "@workspace/layer-colors";
import type { ScheduleService, ScheduleWindow, WindowState } from "./api";

const DAY = 864e5;
const ms = (d: string) => Date.parse(d + "T00:00:00Z");
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

export function fmt(d: string, withYear?: boolean): string {
  return new Date(d + "T00:00:00Z").toLocaleDateString("en-US", {
    month: "short", day: "numeric", ...(withYear ? { year: "numeric" } : {}), timeZone: "UTC",
  });
}
export const addDays = (d: string, n: number) => iso(ms(d) + n * DAY);
export const daysBetween = (a: string, b: string) => Math.round((ms(b) - ms(a)) / DAY);
export const monthOf = (d: string) => d.slice(0, 7);
export const monthStart = (ym: string) => ym + "-01";
export function monthEnd(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return iso(Date.UTC(y, m, 0));
}
export function addMonths(ym: string, n: number): string {
  const [y, m] = ym.split("-").map(Number);
  return iso(Date.UTC(y, m - 1 + n, 1)).slice(0, 7);
}
export function monthLabel(ym: string, short = false): string {
  return new Date(ym + "-01T00:00:00Z").toLocaleDateString("en-US", { month: short ? "short" : "long", ...(short ? {} : { year: "numeric" }), timeZone: "UTC" });
}
/** Sunday-first weeks covering the month. */
export function monthGrid(ym: string): string[][] {
  const first = monthStart(ym);
  const last = monthEnd(ym);
  let d = addDays(first, -new Date(ms(first)).getUTCDay());
  const weeks: string[][] = [];
  while (d <= last) {
    const w: string[] = [];
    for (let i = 0; i < 7; i++) { w.push(d); d = addDays(d, 1); }
    weeks.push(w);
  }
  return weeks;
}

/**
 * The months on the year chart, about 12 at a time. A snow contract can cover six months, and a long contract
 * several years, so the columns always come from the contract's own dates.
 */
export function chartPages(startDate: string, endDate: string): string[][] {
  const months: string[] = [];
  for (let m = monthOf(startDate); m <= monthOf(endDate) && months.length < 240; m = addMonths(m, 1)) months.push(m);
  if (!months.length) months.push(monthOf(startDate));
  const pages: string[][] = [];
  for (let i = 0; i < months.length; i += 12) pages.push(months.slice(i, i + 12));
  // A year that starts mid month touches 13 months. Keep that last bit on the same chart.
  if (pages.length > 1 && pages[pages.length - 1].length === 1) pages[pages.length - 2].push(...pages.pop()!);
  return pages;
}
/** Where a day sits across those equal month columns, in percent. `end` is the far edge of the day. */
export function chartPos(d: string, months: string[], end = false): number {
  const m = monthOf(d);
  if (m < months[0]) return 0;
  if (m > months[months.length - 1]) return 100;
  const days = Number(monthEnd(m).slice(8));
  return ((months.indexOf(m) + (Number(d.slice(8, 10)) - (end ? 0 : 1)) / days) / months.length) * 100;
}
export const inChart = (from: string, to: string, months: string[]) =>
  monthOf(to) >= months[0] && monthOf(from) <= months[months.length - 1];
/** "Apr 2026 to Mar 2027" */
export const pageLabel = (months: string[]) =>
  [months[0], months[months.length - 1]].map((m) => monthLabel(m, true) + " " + m.slice(0, 4)).join(" to ");
/** "Apr 1 to 30" inside one month, so it fits a narrow bar. */
export const range = (a: string, b: string, withYear?: boolean) =>
  !withYear && monthOf(a) === monthOf(b) ? `${fmt(a)} to ${Number(b.slice(8, 10))}` : `${fmt(a, withYear)} to ${fmt(b, withYear)}`;

export const CATEGORIES = WORK_CATEGORIES;
export const CAT_LABEL: Record<string, string> = CATEGORY_LABELS;
export const CAT_COLOR: Record<string, string> = { landscape: "#10b981", irrigation: "#3b82f6", tree: "#a16207", snow: "#64748b", buildings: "#b45309", pavement: "#475569", amenities: "#0891b2", site: "#be185d" };
export const catLabel = (c: string) => CAT_LABEL[c] ?? c;
export const catColor = (c: string) => CAT_COLOR[c] ?? "#64748b";

export const isCounted = (s: ScheduleService) => s.kind === "counted";
export const isBand = (s: ScheduleService) => s.kind === "repeating" || s.kind === "as_needed";
export const actionable = (w: ScheduleWindow) => w.state === "open" || w.state === "overdue";

export function doneCount(s: ScheduleService) { return s.windows.filter((w) => w.state === "done").length; }

export const STATE_LABEL: Record<WindowState, string> = {
  done: "Done", upcoming: "Upcoming", open: "Open now", overdue: "Overdue", in_season: "In season", past: "Season over",
};
export function stateChip(w: ScheduleWindow): string {
  if (w.state === "done" && w.completion) return "Done " + fmt(w.completion.completedOn);
  return STATE_LABEL[w.state] ?? w.state;
}

export function money(cents: number): string {
  const neg = cents < 0;
  const v = Math.abs(cents);
  const dollars = Math.floor(v / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return (neg ? "-$" : "$") + dollars + "." + String(v % 100).padStart(2, "0");
}

export type View = "year" | "month" | "sheet";
export type StateFilter = "done" | "open" | "overdue";
export function parseQuery(search: string): { view: View | null; cat: string | null } {
  const p = new URLSearchParams(search);
  const v = p.get("view");
  return { view: v === "year" || v === "month" || v === "sheet" ? v : null, cat: p.get("cat") };
}
export function buildQuery(search: string, patch: Record<string, string | null>): string {
  const p = new URLSearchParams(search);
  for (const [k, v] of Object.entries(patch)) { if (v == null) p.delete(k); else p.set(k, v); }
  const s = p.toString();
  return s ? "?" + s : "";
}

export function filterServices(services: ScheduleService[], cat: string | null, state: StateFilter | null) {
  return services.filter((s) => (!cat || s.category === cat) && (!state || s.windows.some((w) => w.state === state)));
}

/** Assign non-overlapping lanes to a service's windows, sorted by startDate. */
export function assignLanes(
  windows: ReadonlyArray<Pick<ScheduleWindow, "id" | "startDate" | "endDate">>,
): { lanes: Map<string, number>; laneCount: number } {
  const sorted = [...windows].sort(
    (a, b) => a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate),
  );
  const laneEnds: string[] = [];
  const lanes = new Map<string, number>();
  for (const w of sorted) {
    let idx = laneEnds.findIndex((end) => end < w.startDate);
    if (idx === -1) {
      idx = laneEnds.length;
      laneEnds.push(w.endDate);
    } else {
      laneEnds[idx] = w.endDate;
    }
    lanes.set(w.id, idx);
  }
  return { lanes, laneCount: Math.max(1, laneEnds.length) };
}
