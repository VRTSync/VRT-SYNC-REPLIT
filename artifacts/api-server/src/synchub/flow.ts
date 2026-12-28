import type { HubItem } from "@workspace/db";

type Status = HubItem["status"];
export type ItemState = Pick<HubItem, "status" | "type"> &
  Partial<
    Pick<
      HubItem,
      | "completedAt"
      | "reopenedAt"
      | "plannedDate"
      | "crewUserId"
      | "priceCents"
      | "screenedAt"
      | "approvedAt"
      | "approvedByOverrideId"
    >
  >;

export const REOPEN_DAYS = 14;
export function reopenUntil(item: ItemState) {
  return item.status === "completed" && item.completedAt
    ? new Date(item.completedAt.getTime() + REOPEN_DAYS * 86_400_000)
    : null;
}
export function isClosed(item: ItemState, now: Date) {
  const until = reopenUntil(item);
  return until !== null && now > until;
}
export function isFinished({ status }: ItemState) {
  return ["completed", "cancelled", "declined", "handled_outside"].includes(status);
}
export function isReopened({ reopenedAt, completedAt }: ItemState) {
  return reopenedAt != null && (completedAt == null || completedAt < reopenedAt);
}
export function isScheduled({ plannedDate, status }: ItemState) {
  return plannedDate != null && (status === "acknowledged" || status === "approved");
}

export const dueToday = (item: ItemState, now: Date) => item.plannedDate === denver.format(now);
/** Whole Denver days since the planned date passed; 0 when it isn't late. */
export function daysLate(item: ItemState, now: Date) {
  if (!isScheduled(item)) return 0;
  return Math.max(0, Math.round((Date.parse(denver.format(now)) - Date.parse(item.plannedDate!)) / 86_400_000));
}

// Same calendar as scheduleDates, without loading its runtime database dependency.
const denver = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Denver" });
const monthDay = new Intl.DateTimeFormat("en-US", { timeZone: "America/Denver", month: "short", day: "numeric" });
const labels = {
  needs_routing: ["Needs a contractor", "amber"],
  cancelled: ["Cancelled", "grey"],
  declined: ["Declined", "grey"],
  handled_outside: ["Handled outside VRTSync", "slate"],
  completed: ["Completed", "green"],
  closed: ["Closed", "grey"],
  work_done: ["Work done · invoice to come", "teal"],
  reopened: ["Reopened", "red"],
  price_sent: ["Price sent", "teal"],
  approved: ["Approved", "teal"],
  acknowledged: ["Acknowledged", "teal"],
  submitted: ["Submitted", "grey-blue"],
} as const;
export function displayStatus(item: ItemState, now: Date) {
  if (isScheduled(item)) {
    // Noon UTC is on the selected calendar date in Denver in both seasons.
    const date = monthDay.format(new Date(`${item.plannedDate}T12:00:00Z`));
    if (daysLate(item, now)) return { key: "scheduled", label: `Late · Planned for ${date}`, tone: "red" } as const;
    return { key: "scheduled", label: `Scheduled · For ${date}`, tone: "blue" } as const;
  }
  const key = isClosed(item, now)
    ? "closed"
    : item.status === "submitted" && isReopened(item)
      ? "reopened"
      : item.status;
  const [label, tone] = labels[key];
  return { key, label, tone } as const;
}
export function overLimit(item: ItemState, limitCents: number) {
  return item.priceCents != null && item.priceCents > limitCents;
}
export function waitingOn(item: ItemState, limitCents: number) {
  switch (item.status) {
    case "needs_routing":
      return { party: "routing" } as const;
    case "submitted":
    case "work_done":
      return { party: "contractor" } as const;
    case "approved":
    case "acknowledged":
      return { party: item.crewUserId ? "crew" : "contractor" } as const;
    case "price_sent":
      if (overLimit(item, limitCents)) return { party: "hoa_admin" } as const;
      return item.screenedAt || item.approvedAt ? null : ({ party: "pm" } as const);
    default:
      return null;
  }
}
export function workStarted(item: ItemState, now: Date) {
  return (
    item.crewUserId != null ||
    (item.plannedDate != null && item.plannedDate <= denver.format(now)) ||
    item.status === "work_done" ||
    item.status === "completed"
  );
}

const cancellable = ["needs_routing", "submitted", "acknowledged", "price_sent", "approved"] as const;
export const TRANSITIONS = {
  route: { from: ["needs_routing"], to: "submitted" },
  reroute: { from: ["submitted", "acknowledged", "price_sent", "approved"], to: "submitted" },
  not_ours: { from: ["submitted", "acknowledged"], to: "needs_routing" },
  handled_outside: { from: [...cancellable, "work_done"], to: "handled_outside" },
  acknowledge: { from: ["submitted"], to: "acknowledged" },
  send_price: { from: ["submitted", "acknowledged", "price_sent"], to: "price_sent" },
  screen: { from: ["price_sent"], to: "price_sent" },
  approve: { from: ["price_sent"], to: "approved" },
  decline_close: { from: ["price_sent"], to: "declined" },
  ask_revision: { from: ["price_sent"], to: "submitted" },
  crew_done: { from: ["approved"], to: "work_done" },
  complete: { from: ["acknowledged", "approved", "work_done"], to: "completed" },
  reopen: { from: ["completed"], to: "submitted" },
  cancel: { from: cancellable, to: "cancelled" },
  take_back_override: { from: ["approved"], to: "price_sent" },
} as const satisfies Record<string, { from: readonly Status[]; to: Status }>;
export type Action = keyof typeof TRANSITIONS;

// The current community limit is decision context, never a snapshot on the item.
export function canTransition(action: Action, item: ItemState, now: Date, limitCents = 50000) {
  if (!Object.hasOwn(TRANSITIONS, action) || item.type === "project") return false;
  const from: readonly Status[] = TRANSITIONS[action].from;
  if (!from.includes(item.status)) return false;
  switch (action) {
    case "screen":
      return overLimit(item, limitCents);
    case "crew_done":
      return item.type === "extra_work" && item.crewUserId != null;
    case "complete":
      return item.status === "acknowledged" ? item.type === "service_request" : item.type === "extra_work";
    case "reopen":
      return reopenUntil(item) !== null && !isClosed(item, now);
    case "take_back_override":
      return item.approvedByOverrideId != null && !workStarted(item, now);
    default:
      return true;
  }
}

export function acknowledgeTarget(item: ItemState) {
  return item.type === "extra_work" && isReopened(item) && item.approvedAt ? "approved" : "acknowledged";
}
