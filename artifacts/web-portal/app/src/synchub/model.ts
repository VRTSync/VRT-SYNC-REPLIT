/* Pure helpers for the SyncHub list: URL state, dates, tones and wording. */
import type { HubCounts, HubRow } from "./api";

export const FILTERS = ["needs_me", "open", "unread", "done"] as const;
export const FINISHED = ["all", "completed", "outside", "cancelled", "declined"] as const;
export const CATEGORIES = ["landscape", "irrigation", "tree", "snow"] as const;
export const KINDS = ["service_request", "extra_work"] as const;
export const SORTS = ["needs_me", "recent", "newest", "oldest"] as const;

export type Filter = (typeof FILTERS)[number];
export type Finished = (typeof FINISHED)[number];
export type Category = (typeof CATEGORIES)[number];
export type Kind = (typeof KINDS)[number];
export type Sort = (typeof SORTS)[number];

export const FILTER_LABEL: Record<Filter, string> = { needs_me: "Needs me", open: "All open", unread: "Unread", done: "Done and closed" };
export const FINISHED_LABEL: Record<Finished, string> = {
  all: "All finished", completed: "Completed or closed", outside: "Handled outside VRTSync", cancelled: "Cancelled", declined: "Declined",
};
export const CATEGORY_LABEL: Record<Category, string> = { landscape: "Landscape", irrigation: "Irrigation", tree: "Tree", snow: "Snow" };
export const KIND_LABEL: Record<Kind, string> = { service_request: "Service Request", extra_work: "Extra Work" };
export const SORT_LABEL: Record<Sort, string> = { needs_me: "Needs me first", recent: "Latest activity", newest: "Newest first", oldest: "Oldest first" };

export type ViewerKind = "staff" | "pm" | "hoa_admin" | "board" | "am" | "crew";
const VIEWER: Record<string, ViewerKind> = {
  admin: "staff", property_manager: "pm", hoa_admin: "hoa_admin", hoa_member: "board", contractor_manager: "am", contractor: "crew",
};
/** The API's viewer kind, known from the role before the list loads. Unknown roles get the read-only view. */
export const viewerKind = (role: string): ViewerKind => VIEWER[role] ?? "board";
export const offersNeedsMe = (v: ViewerKind) => v !== "board" && v !== "staff";

/** What the address bar asks for. Null means not chosen. */
export interface ListQuery {
  filter: Filter | null;
  finished: Finished | null;
  category: Category | null;
  kind: Kind | null;
  sort: Sort | null;
  q: string;
}
export function parseQuery(search: string, needsMe = true): ListQuery {
  const p = new URLSearchParams(search);
  const one = <T extends string>(key: string, allowed: readonly T[]) => {
    const v = p.get(key) as T | null;
    return v && allowed.includes(v) && (needsMe || v !== "needs_me") ? v : null;
  };
  const filter = one("filter", FILTERS);
  return {
    filter,
    // Only means something in Done and closed, where it has its own dropdown.
    finished: filter === "done" ? one("finished", FINISHED) : null,
    category: one("category", CATEGORIES),
    kind: one("kind", KINDS),
    sort: one("sort", SORTS),
    q: (p.get("q") ?? "").trim(),
  };
}
/** Applies a patch to the current search string, keeping keys it doesn't know. */
export function buildQuery(search: string, patch: Partial<Record<keyof ListQuery | "item", string | null>>): string {
  const p = new URLSearchParams(search);
  for (const [k, v] of Object.entries(patch)) {
    if (v) p.set(k, v);
    else p.delete(k);
  }
  const s = p.toString();
  return s ? "?" + s : "";
}
/** The same default the API uses when no filter is sent. */
export const resolveFilter = (filter: Filter | null, counts: HubCounts): Filter => filter ?? (counts.needs_me > 0 ? "needs_me" : "open");
export const isNarrowed = (q: ListQuery) => !!(q.category || q.kind || q.q || (q.finished && q.finished !== "all"));

const TZ = "America/Denver";
const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const monthDay = new Intl.DateTimeFormat("en-US", { timeZone: TZ, month: "short", day: "numeric" });
const clock = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
/** "Today 2:20 PM", "Yesterday", "Dec 18", or "Dec 18, 2025" for another year. Denver time. */
export function activityLabel(at: string, now = new Date()): string {
  const d = new Date(at);
  const day = dayKey.format(d);
  const today = dayKey.format(now);
  if (day === today) return "Today " + clock.format(d).replace(/\u202f/g, " ");
  // Calendar days, not 24 hours: daylight saving makes some days 23 or 25 hours long.
  if (Date.parse(today) - Date.parse(day) === 864e5) return "Yesterday";
  return monthDay.format(d) + (day.slice(0, 4) === today.slice(0, 4) ? "" : ", " + day.slice(0, 4));
}

const STATUS_CLASS: Record<string, string> = {
  teal: "", blue: "s-sched", green: "s-done", grey: "s-x", slate: "s-out", amber: "s-route", red: "s-ro", "grey-blue": "s-sub",
};
export const statusClass = (tone: string) => STATUS_CLASS[tone] ?? "";
const WAITING_CLASS: Record<string, string> = { red: "wo-you", grey: "wo-other", purple: "wo-board", teal: "wo-mine" };
export const waitingClass = (tone: string) => WAITING_CLASS[tone] ?? "wo-other";

const FINISHED_STATUS = ["completed", "closed", "cancelled", "declined", "handled_outside"];
export const isFinished = (row: HubRow) => FINISHED_STATUS.includes(row.status.key);

export const needYou = (n: number) => `${n} ${n === 1 ? "needs" : "need"} you`;

const FOOT: Record<Filter, string> = { needs_me: "waiting on you", open: "open", unread: "unread", done: "finished" };
export const footText = (filter: Filter, shown: number, counts: HubCounts) => `${shown} of ${counts[filter]} ${FOOT[filter]}`;

/** Splits a needs-me-first list. `more` means later pages exist, so totals come from the counts. */
export function groupRows(rows: HubRow[], counts: HubCounts, more: boolean) {
  const mine = rows.filter((r) => r.needsMe.needs);
  const rest = rows.filter((r) => !r.needsMe.needs);
  // Rows arrive needs-me first, so seeing any other row means the first group is complete.
  const mineTotal = rest.length || !more ? mine.length : counts.needs_me;
  return { mine, rest, mineTotal, restTotal: more ? Math.max(rest.length, counts.open - mineTotal) : rest.length };
}

export type EmptyCase = "no_match" | "brand_new" | Filter;
export function emptyCase(query: ListQuery, filter: Filter, counts: HubCounts): EmptyCase {
  if (isNarrowed(query)) return "no_match";
  if (!counts.open && !counts.done) return "brand_new";
  return filter;
}

export function subLine(viewer: ViewerKind, company: string): string {
  if (viewer === "board") return "Work orders for this property. The HOA Admin acts for the board; you can follow along and talk in Board only.";
  if (viewer === "crew") return `Jobs ${company} has put you on.`;
  if (viewer === "staff") return "All work orders on this property.";
  return "Work orders for this property, with everything said and done on each one.";
}
