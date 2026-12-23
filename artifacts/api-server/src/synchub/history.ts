import type { HubEvent } from "@workspace/db";
import type { HubViewer } from "../policy/synchub";
export type Person = { name: string; roleLabel: string; crew: boolean };
export type Names = {
  company: (id: unknown) => string;
  person: (id: unknown) => Person;
  management: string;
  contractor: string;
  category: string;
  authorized: Map<string, string>;
  mentioned: Set<string>;
};
export const money = (cents: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: cents % 100 ? 2 : 0,
  }).format(cents / 100);
export const dateLabel = (date: Date | string) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "America/Denver", month: "short", day: "numeric" }).format(
    typeof date === "string" ? new Date(date + "T12:00Z") : date,
  );
const reasons = new Map(
  Object.entries({
    not_in_contract: "not in contract",
    wrong_property: "wrong property",
    already_reported: "already reported",
    other: "other",
    not_done: "not done",
    not_right: "not done right",
    damage: "damage",
    came_back: "problem came back",
    no_longer_needed: "no longer needed",
    duplicate: "duplicate",
    mistake: "mistake",
    no_contractor: "no contractor",
    urgent: "urgent",
    board_picked: "board picked a vendor",
    cheaper: "cheaper",
  }),
);
export const reasonLabel = (code: unknown) => reasons.get(String(code)) ?? String(code ?? "").replaceAll("_", " ");
export const laneLabel = (key: string, n: Names) =>
  key === "everyone" ? "Everyone" : key === "board" ? "Board only" : `${n.company(key.slice(8))} only`;
const escape = (s: unknown) =>
  String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
const bold = (name: string) => `<b>${escape(name)}</b>`;
export function eventText(e: HubEvent, _viewer: HubViewer, n: Names) {
  const d = e.data,
    id = e.actorUserId,
    p = n.person(id);
  const who = id
    ? bold(p.name) + (p.crew || n.mentioned.has(id) ? "" : ` (${escape(p.roleLabel)})`)
    : "The system";
  const text = (line: string, tone = "k", group = "step") => {
    if (id && line.includes(who)) n.mentioned.add(id);
    return { at: e.at, text: line, tone, group };
  };
  const company = (id: unknown) => bold(n.company(id));
  const note = d.note ? `: “${escape(d.note)}”` : "";
  const photos = `${Number(d.photoCount)} photo${d.photoCount === 1 ? "" : "s"}`;
  const amount = money(Number(d.cents));
  const reason = escape(reasonLabel(d.reason));
  const planned = typeof d.plannedDate === "string" ? dateLabel(d.plannedDate) : null;
  switch (e.kind) {
    case "sent":
      return text(
        d.toCompanyId
          ? `${who} sent it to ${company(d.toCompanyId)}`
          : `${who} sent it. No contractor here holds ${escape(n.category)}, so it went to ${bold(n.management)} to route`,
      );
    case "routed":
      return text(`${who} routed it to ${company(d.toCompanyId)}`, "k", "people");
    case "rerouted":
      return text(
        `${who} moved it from ${company(d.fromCompanyId)} to ${company(d.toCompanyId)}: “${escape(d.reason)}”`,
        d.afterAcceptance ? "r" : "k",
        "people",
      );
    case "not_ours":
      return text(`${who} sent it back to route: ${reason}`, "", "people");
    case "acknowledged":
      return text(`${who} acknowledged it${planned ? " and planned it for " + planned : ""}`);
    case "planned":
      return text(`${who} ${planned ? "planned it for " + planned : "removed the planned date"}`);
    case "crew_assigned":
      return text(
        `${who} ${d.crewUserId ? "assigned " + bold(n.person(d.crewUserId).name) : "took the crew off" + (d.reason === "crew_features_off" ? " (crew features turned off)" : "")}`,
        "k",
        "people",
      );
    case "price_sent":
      return text(
        `${who} ` +
          (Number(d.round) > 1 && d.reason
            ? `changed the price to ${amount}: “${escape(d.reason)}”`
            : `sent a price: ${amount}`),
        "p",
        "money",
      );
    case "screened":
      return text(
        `${who} screened it and recommends ${d.rec === "approve" ? "approving" : d.rec === "decline" ? "declining" : "nothing either way"}${note}`,
        "p",
        "money",
      );
    case "approved":
      return text(
        d.overrideId
          ? `VRTSync staff approved ${amount} for ${bold(n.person(n.authorized.get(String(d.overrideId))).name)} (Staff override)`
          : `${who} approved ${amount}${note}`,
        "p",
        "money",
      );
    case "declined":
      return text(`${who} declined it${note}`, "p", "money");
    case "revision_asked":
      return text(`${who} asked for a revised price${note}`, "p", "money");
    case "alerted":
      return text(
        d.who === "pm"
          ? "The Property Manager was told the HOA Admin decided before screening"
          : "The HOA Admin was told the Property Manager approved it alone",
        "",
        "alert",
      );
    case "crew_done":
      return text(
        `${bold(p.crew ? p.name : n.contractor + " crew")} marked it done with ${photos} · invoice to come`,
      );
    case "completed":
      return text(
        `${who} marked it completed${d.photoCount ? " with " + photos : ""}${d.invoice ? " and the invoice" : ""}`,
      );
    case "reopened":
      return text(`${who} reopened it: ${reason} · “${escape(d.note)}”`, "r");
    case "cancelled":
      return text(`${who} cancelled it: ${reason}`, "");
    case "handled_outside":
      return text(`${who} marked it handled outside VRTSync by ${bold(String(d.vendor))}: ${reason}`, "");
    case "override_confirmed":
      return text(`${who} confirmed the staff approval`, "p", "money");
    case "override_disputed":
      return text(`${who} said the staff approval wasn't right${note}`, "r", "money");
    case "override_taken_back":
      return text("The staff approval was taken back", "r", "money");
    case "message_deleted":
      return text(`${who} deleted a message in ${escape(laneLabel(String(d.laneKey), n))}`, "", "people");
    case "follow_up":
      return text(`${who} started follow-up #${Number(d.number)}`);
    default:
      return text("Item updated", "");
  }
}
