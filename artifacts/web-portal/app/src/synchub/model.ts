/* Pure helpers for the SyncHub list: URL state, dates, tones and wording. */
import { CATEGORY_LABELS, WORK_CATEGORIES, type WorkCategory } from "@workspace/layer-colors";
import type { HubCounts, HubRow, HubItem, HubEvent } from "./api";

export const FILTERS = ["needs_me", "open", "late", "unread", "done"] as const;
export const FINISHED = ["all", "completed", "outside", "cancelled", "declined"] as const;
export const CATEGORIES = WORK_CATEGORIES;
export const KINDS = ["service_request", "extra_work"] as const;
export const SORTS = ["needs_me", "recent", "newest", "oldest"] as const;

export type Filter = (typeof FILTERS)[number];
export type Finished = (typeof FINISHED)[number];
export type Category = WorkCategory;
export type Kind = (typeof KINDS)[number];
export type Sort = (typeof SORTS)[number];

export const FILTER_LABEL: Record<Filter, string> = { needs_me: "Needs me", open: "All open", late: "Late", unread: "Unread", done: "Done and closed" };
export const FINISHED_LABEL: Record<Finished, string> = {
  all: "All finished", completed: "Completed or closed", outside: "Handled outside VRTSync", cancelled: "Cancelled", declined: "Declined",
};
export const CATEGORY_LABEL = CATEGORY_LABELS;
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
export function buildQuery(search: string, patch: Partial<Record<keyof ListQuery | "item" | "new" | "followUp" | "asset", string | null>>): string {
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
export const isFinished = (row: Pick<HubRow,"status">) => FINISHED_STATUS.includes(row.status.key);

export const needYou = (n: number) => `${n} ${n === 1 ? "needs" : "need"} you`;

const FOOT: Record<Filter, string> = { needs_me: "waiting on you", open: "open", late: "late", unread: "unread", done: "finished" };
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

export function subLine(viewer: ViewerKind, company: string, property = true): string {
  if (viewer === "board") return "Work orders for this property. The HOA Admin acts for the board; you can follow along and talk in Board only.";
  if (viewer === "crew") return `Jobs ${company} has put you on.`;
  if (viewer === "staff") return property ? "All work orders on this property." : "All work orders on every property.";
  return property ? "Work orders for this property, with everything said and done on each one." : "Work orders on all your properties, together.";
}

export const dollars = (n: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: n % 100 ? 2 : 0,
  }).format(n / 100);
export function itemDate(at?: string | null) {
  return at ? monthDay.format(new Date(at.length === 10 ? at + "T12:00Z" : at)) : "";
}
export const eventTime = (at: string) => itemDate(at) + " · " + clock.format(new Date(at));
export const decodeText = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
// L1b sends formatted history only. Match the server's leading verb, never a name or quoted note.
function verb(e: HubEvent) {
  return e.text.replace(/^(?:<b>[^<]*<\/b>(?: \([^)]*\))?|VRTSync staff|The system) /, "");
}
export function revisionNote(events: HubEvent[]) {
  const line = events
    .map(verb)
    .reverse()
    .find((s) => /^(asked for a revised price|sent a price:|changed the price to |moved it from )/.test(s));
  return line?.startsWith("asked for a revised price")
    ? decodeText(line.slice("asked for a revised price".length).replace(/^: “|”$/g, ""))
    : "";
}
const limitText = (cents: number) => (cents ? `${dollars(cents)} limit` : "the HOA Admin approves every price here");
export function trackerSteps(i: HubItem, events: HubEvent[]) {
  const extra = i.type === "extra_work",
    key = i.status.key,
    crew = !!i.instructions;
  const steps = extra
    ? ["Submitted", "Price sent", "Approved", "Completed", "Closed"]
    : ["Submitted", "Acknowledged", "Completed", "Closed"];
  const match: Record<string, RegExp> = {
    Submitted: /^sent it(?: to |\.)/,
    Acknowledged: /^acknowledged it/,
    "Price sent": /^(sent a price:|changed the price to )/,
    Approved: /^approved \$/,
    Completed: /^marked it completed/,
  };
  const dates = steps.map((s, index) => {
    if (crew) return "";
    if (s === "Closed") return key === "closed" ? itemDate(i.completion?.reopenUntil) : "";
    const hits = events.filter((e) => match[s].test(verb(e)));
    return itemDate(hits.at(index === 0 ? 0 : -1)?.at);
  });
  const end = steps.length - 1,
    work = end - 1;
  const reached =
    key === "closed"
      ? end
      : key === "completed"
        ? work
        : ["approved", "acknowledged", "scheduled", "work_done", "reopened"].includes(key)
          ? extra && ["acknowledged", "scheduled"].includes(key) && !i.approval && !crew
            ? 0
            : work - 1
          : key === "price_sent"
            ? 1
            : 0;
  // The lit step is where the work order is now, never the one still to come.
  const over = ["completed", "closed"].includes(key);
  const result = steps.map((label, n) => ({
    label,
    note: n <= reached ? dates[n] : "",
    state: n > reached ? "future" : n === reached && !over ? "current" : "done",
  }));
  if (key === "needs_routing") {
    result[0] = { label: "Needs a contractor", note: dates[0], state: "amber" };
    result[1].state = "future";
  }
  if (key === "declined")
    return [
      result[0],
      { label: "Price sent", state: "red", note: crew ? "Declined" : "Declined " + itemDate(i.finish?.at) },
    ];
  if (key === "cancelled" || key === "handled_outside" || i.former) {
    const label = i.former ? "Moved" : key === "cancelled" ? "Cancelled" : "Handled outside";
    return result
      .filter((_, n) => n === 0 || dates[n])
      .map((s, n) => ({ ...s, note: dates[n], state: "grey" }))
      .concat({ label, state: "grey", note: crew ? "" : itemDate(i.former?.removedAt ?? i.finish?.at) });
  }
  if (key === "completed" && i.completion?.reopenUntil && !crew)
    result[end].note = "Closes on its own " + itemDate(i.completion.reopenUntil);
  if (key === "reopened") {
    result[work] = {
      label: "Completed",
      state: "red",
      note: crew ? "Reopened" : "Reopened " + itemDate(i.reopen?.at),
    };
  }
  if (key === "work_done") result[work].note = "Work done · invoice to come";
  return result;
}
function reason(code: string | null) {
  const labels: Record<string, string> = {
    not_in_contract: "not in their contract",
    wrong_property: "not on this property",
    other: "another reason",
    not_done: "the work wasn’t done",
    not_right: "not done right",
    damage: "something was damaged",
    came_back: "the problem came back",
    duplicate: "sent twice",
    mistake: "sent by mistake",
    no_contractor: "no contractor on VRTSync could do it",
    urgent: "it was urgent",
    cheaper: "it cost less",
    board_picked: "board picked a vendor",
  };
  return code ? (labels[code] ?? code.replaceAll("_", " ")) : "";
}
export function nextStep(i: HubItem, revision = "") {
  const card = (tone: string, title: string, ...notes: (string | null | undefined)[]) => ({
    tone,
    title,
    context: notes.filter(Boolean).reduce<string>((all, n) => (all ? all + (all.endsWith(".") ? " " : " · ") : "") + n, ""),
  });
  const f = i.finish,
    c = i.completion,
    m = i.former,
    p = i.instructions ? null : i.price,
    key = i.status.key;
  if (m)
    return card(
      "grey",
      `Moved to ${m.toCompany ?? "another contractor"} on ${itemDate(m.removedAt)}${m.reason ? `: “${m.reason}”` : ""}. You can read what happened up to the move.`,
    );
  const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
  const reminded = i.remindedAt ? `VRTSync sent a reminder ${itemDate(i.remindedAt)}.` : "";
  if (i.daysLate) {
    const mine = i.needsMe.needs;
    return card(
      "red",
      mine ? `Late: this was planned for ${itemDate(i.plannedDate)}` : `${days(i.daysLate)} late: ${i.contractor?.name ?? "the contractor"} planned it for ${itemDate(i.plannedDate)}`,
      i.safety ? "Safety issue" : "",
      i.instructions
        ? "Mark it done when you finish."
        : mine
          ? "Finish it, or set a new date so everyone knows."
          : i.actions.some((a) => a.key === "reroute")
            ? "Ask them in Everyone, or change the contractor from the menu."
            : "",
      mine ? "" : reminded,
    );
  }
  const waited = i.daysWaiting >= 2 ? `Waiting ${days(i.daysWaiting)}` : "";
  if (i.needsMe.needs) {
    const can = (k: string) => i.actions.some((a) => a.key === k);
    const safety = [i.safety ? "Safety issue" : "", waited].filter(Boolean).join(" · ");
    if (i.override?.confirmForYou)
      return card("orange", i.needsMe.reason ?? "Confirm a staff approval", p ? `${dollars(p.cents)} · ${limitText(p.limitCents)}` : "");
    if (key === "price_sent" && p && can("approve")) {
      const s = i.screening;
      return card(
        "orange",
        `Approve ${dollars(p.cents)}?`,
        safety,
        !p.limitCents
          ? "Every price at this property comes to you."
          : p.overLimit
            ? `It's over the ${dollars(p.limitCents)} limit, so you decide.`
            : `It's at or under the ${dollars(p.limitCents)} limit, so you approve it on your own.`,
        !p.limitCents || !p.overLimit
          ? ""
          : s
            ? `${s.by} ${s.rec === "approve" ? "recommends approving" : s.rec === "decline" ? "recommends declining" : "reviewed it and has no recommendation"}.`
            : "The Property Manager hasn't reviewed it yet.",
      );
    }
    if (key === "price_sent" && p && can("screen"))
      return card(
        "orange",
        `Review the price of ${dollars(p.cents)}`,
        safety,
        `It's over the ${dollars(p.limitCents)} limit, so the HOA Admin decides. Send your recommendation.`,
      );
    if (key === "needs_routing") return card("orange", "Send it to a contractor", safety, "Nobody has this work order yet.");
    if (key === "reopened" && i.reopen)
      return card("orange", "Reopened: it needs another look", safety, [reason(i.reopen.reason), i.reopen.note].filter(Boolean).join(": "));
    if (can("send_price") && !p)
      return card("orange", "Send a price", safety, "It needs an approved price before work starts.");
    if (key === "submitted" && revision) return card("orange", i.needsMe.reason ?? "Send a new price", safety, revision);
    if (key === "submitted")
      return card("orange", "Acknowledge it", safety, `Let ${i.createdBy.name} know you have it. You can set a date too.`);
    return card("orange", i.needsMe.reason ?? "", safety);
  }
  if (key === "closed") return card("grey", `Closed ${itemDate(c?.reopenUntil)}.`);
  if (key === "completed" && c)
    return card(
      "green",
      `Completed ${itemDate(c.on || c.at)} by ${i.contractor?.name ?? c.by}.`,
      c.note,
      c.reopenUntil ? `Can be reopened until ${itemDate(c.reopenUntil)}.` : "",
    );
  if (f) {
    const when = itemDate(f.at);
    if (key === "declined") return card("red", `Declined ${when} by ${f.by}.`, f.note);
    if (key === "cancelled") return card("grey", `Cancelled ${when} by ${f.by}: ${reason(f.reason)}.`, f.note);
    return card("slate", `Handled outside VRTSync by ${f.vendor} on ${when}: ${reason(f.reason)}.`, f.note);
  }
  if (i.crew && i.waitingOn.label === "Your crew")
    return card("teal", "Your crew is on it" + (i.plannedDate ? ", planned for " + itemDate(i.plannedDate) : ""));
  if (key === "scheduled" && i.plannedDate && !i.instructions)
    return i.waitingOn.label === "You"
      ? card("teal", `Planned for ${itemDate(i.plannedDate)}`, "Nothing to do until then. Mark it completed when the work is done.")
      : card("teal", `${i.contractor?.name ?? "The contractor"} planned it for ${itemDate(i.plannedDate)}`);
  const verbs: Record<string, string> = {
    needs_routing: "choose a contractor",
    submitted: p ? "send a new price" : "acknowledge it",
    reopened: "acknowledge it",
    price_sent: "approve or decline" + (p ? " " + dollars(p.cents) : ""),
    work_done: "add the invoice",
  };
  const what =
    verbs[key] ??
    (i.type === "extra_work" && !p && !i.instructions && ["acknowledged", "scheduled"].includes(key)
      ? "send a price"
      : "do the work");
  return card("grey", `Waiting on ${i.waitingOn.label} to ${what}`, waited, waited && reminded);
}
