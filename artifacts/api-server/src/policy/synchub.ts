import { sql } from "drizzle-orm";
import { hubItemCompanies } from "@workspace/db";
import { money } from "../synchub/history";
import type { HubChange, User, Company, HubEvent, HubItem, HubItemCompany } from "@workspace/db";
import type { Actor } from "./actor";
import * as flow from "../synchub/flow";

const kinds = {
  admin: "staff",
  property_manager: "pm",
  hoa_admin: "hoa_admin",
  hoa_member: "board",
  contractor_manager: "am",
  contractor: "crew",
} as const;
export type HubViewer = {
  kind: (typeof kinds)[keyof typeof kinds];
  userId: string;
  companyId: string | null;
  former: boolean;
  removedAt: Date | null;
  addedAt: Date | null;
  pendingOverride: boolean;
};
export type HubContext = {
  access: boolean;
  company: Company | undefined;
  companies: HubItemCompany[];
  pendingOverride?: boolean;
  joinedAt?: Date | null;
};
export function communityViewer(actor: Actor, access: boolean, company: Company | undefined): HubViewer | null {
  if (!access || !Object.hasOwn(kinds, actor.role)) return null;
  const kind = kinds[actor.role as keyof typeof kinds];
  const validCompany =
    company?.id === actor.companyId && company.kind === (kind === "pm" ? "management_company" : "contractor");
  return {
    kind,
    userId: actor.id,
    companyId: validCompany ? actor.companyId : null,
    former: false,
    removedAt: null,
    addedAt: null,
    pendingOverride: false,
  };
}
export function crewFeaturesOff(v: HubViewer, company?: Company) {
  return v.kind === "crew" && (!v.companyId || !company?.crewFeatures);
}
/** Null for anyone who doesn't work for a contractor company. */
export function crewFeaturesView(v: HubViewer, company?: Company) {
  const contractor = (v.kind === "am" || v.kind === "crew") && v.companyId ? company : undefined;
  return {
    crewFeatures: contractor?.crewFeatures ?? null,
    crewFeaturesRequestedAt: contractor?.crewFeaturesRequestedAt ?? null,
  };
}
export const canRequestCrewFeatures = (u: User, company?: Company) =>
  u.isActive && u.role === "contractor_manager" && company?.kind === "contractor" && company.isActive;
export const canSetApprovalLimit = (u: User, member: boolean) =>
  u.isActive && (u.role === "admin" || (u.role === "property_manager" && member));
export const isStaff = (u: User) => u.role === "admin";
export const canReadSyncHubReports = (a: Actor) => a.role === "admin";
// A returned assignment is audit history, not a former-view grant. The removal and
// its not_ours event share one database timestamp. Explicit reassignment clears it.
export function visibleHubLink() {
  return sql`(${hubItemCompanies.removedAt} is null or not exists (
 select from hub_events e where e.item_id=${hubItemCompanies.itemId} and e.kind='not_ours' and e.at=${hubItemCompanies.removedAt}))`;
}
export function hubViewer(actor: Actor, item: HubItem, ctx: HubContext): HubViewer | null {
  const v = communityViewer(actor, ctx.access, ctx.company);
  if (!v) return null;
  v.pendingOverride = !!ctx.pendingOverride;
  v.addedAt = ctx.joinedAt ?? null;
  if (v.kind === "crew")
    return !crewFeaturesOff(v, ctx.company) &&
      item.status !== "needs_routing" &&
      item.contractorCompanyId === v.companyId &&
      item.crewUserId === actor.id
      ? v
      : null;
  if (v.kind !== "am") return v;
  const link = ctx.companies.find((c) => c.itemId === item.id && c.companyId === v.companyId);
  if (!link || item.status === "needs_routing" || (!link.removedAt && item.contractorCompanyId !== v.companyId))
    return null;
  return {
    ...v,
    addedAt: v.addedAt && v.addedAt > link.addedAt ? v.addedAt : link.addedAt,
    removedAt: link.removedAt,
    former: !!link.removedAt,
  };
}
export const seesPrices = (v: HubViewer) => v.kind !== "crew";
export const seesHistory = (v: HubViewer) => v.kind !== "crew";
export const canCreateHubItem = (v: HubViewer) =>
  !v.former && (v.kind === "am" ? !!v.companyId : ["staff", "pm", "hoa_admin"].includes(v.kind));
export const offersNeedsMe = (v: HubViewer) => !v.former && !["board", "staff"].includes(v.kind);
export function seesLane(v: HubViewer, key: string) {
  if (v.kind === "crew") return false;
  if (key === "everyone") return !v.former;
  if (key === "board") return ["staff", "hoa_admin", "board"].includes(v.kind);
  return (
    /^company:[^:]+$/.test(key) &&
    (v.kind === "staff" ||
      ((v.kind === "am" || v.kind === "pm") && !!v.companyId && key === `company:${v.companyId}`))
  );
}
export function canWriteLane(v: HubViewer, key: string) {
  if (!seesLane(v, key) || v.former) return false;
  if (key === "everyone") return v.kind !== "board";
  return v.kind !== "staff";
}
export function lanesFor(v: HubViewer, item: HubItem, companyIds: string[] = []) {
  const ids = new Set([item.contractorCompanyId, ...companyIds, ...(v.kind === "staff" ? [] : [v.companyId])]);
  return [
    "everyone",
    "board",
    ...Array.from(ids)
      .filter(Boolean)
      .map((id) => `company:${id}`),
  ].filter((k) => seesLane(v, k));
}
export const withinCutoff = (v: HubViewer, at: Date) => !v.removedAt || at <= v.removedAt;
export function removalEvent(v: HubViewer, events: HubEvent[]) {
  if (!v.removedAt) return undefined;
  const cutoff = v.removedAt.getTime();
  return events
    .filter((e) => e.kind === "rerouted" && e.data.fromCompanyId === v.companyId)
    .sort((a, b) => Math.abs(+a.at - cutoff) - Math.abs(+b.at - cutoff))[0];
}
export function seesBanner(v: HubViewer, event: HubEvent, move?: HubEvent) {
  if (event.kind !== "rerouted" || event.data.afterAcceptance !== true || !seesHistory(v)) return false;
  if (v.addedAt && v.addedAt > event.at) return false;
  if (v.former) return move?.id === event.id;
  return v.kind !== "am" || (!!v.addedAt && v.addedAt <= event.at && event.data.fromCompanyId === v.companyId);
}
export function needsMe(v: HubViewer, i: HubItem, limit: number, now: Date) {
  const no = { needs: false } as const;
  const yes = (reason: string) => ({ needs: true, reason }) as const;
  if (!offersNeedsMe(v)) return no;
  if (v.pendingOverride) return yes("Confirm a staff approval");
  const party = flow.waitingOn(i, limit)?.party;
  if (v.kind === "pm" || v.kind === "hoa_admin") {
    if (party === "routing") return yes("Send it to a contractor");
    if (i.status === "price_sent" && !i.approvedAt && !i.declinedAt) {
      if (!flow.overLimit(i, limit)) return v.kind === "pm" ? yes("Approve or decline") : no;
      if (v.kind === "hoa_admin") return yes("Approve or decline");
      if (!i.screenedAt) return yes("Review the price for the HOA Admin");
    }
  }
  if (v.kind === "crew" && party === "crew") return yes("Mark it done");
  if (v.kind === "am") {
    if (flow.daysLate(i, now)) return yes("Finish it or set a new date");
    // A date still to come is an answer. It comes back on the day.
    if (flow.isScheduled(i) && !flow.dueToday(i, now)) return no;
    if (i.status === "submitted") {
      if (i.revisionRequestedAt && (!i.priceSentAt || i.revisionRequestedAt > i.priceSentAt))
        return yes("Send a new price");
      if (flow.isReopened(i)) return yes("Reopened: acknowledge");
      return yes(i.type === "extra_work" && i.priceCents == null ? "Send a price" : "Acknowledge");
    }
    if (i.status === "acknowledged" && i.type === "extra_work" && i.priceCents == null) return yes("Send a price");
    if (
      (i.status === "approved" || (i.status === "acknowledged" && i.type === "service_request")) &&
      !i.crewUserId
    )
      return yes("Mark it completed");
    if (i.status === "work_done") return yes("Add the invoice");
  }
  return no;
}
export function waitingOnFor(
  v: HubViewer,
  i: HubItem,
  limit: number,
  names: { management: string; contractor: string },
) {
  const you = { label: "You", tone: "red" };
  const grey = (label: string) => ({ label, tone: "grey" });
  switch (v.former ? null : flow.waitingOn(i, limit)?.party) {
    case "routing":
      return v.kind === "pm" || v.kind === "hoa_admin" ? you : grey(names.management);
    case "contractor":
      return v.kind === "am" ? you : grey(names.contractor);
    case "crew":
      return v.kind === "am"
        ? { label: "Your crew", tone: "teal" }
        : v.kind === "crew"
          ? you
          : grey(names.contractor);
    case "pm":
      return v.kind === "pm" ? you : grey(names.management);
    case "hoa_admin":
      // The Property Manager reviews the price first, so until then it is theirs to move along.
      return v.kind === "hoa_admin" || (v.kind === "pm" && !i.screenedAt)
        ? you
        : { label: "HOA Admin", tone: "purple" };
    default:
      return grey("—");
  }
}
export const canSeeReopenDeadline = (v: HubViewer) => v.kind === "pm" || v.kind === "hoa_admin";
export const seesCrewInstructions = (v: HubViewer) => v.kind === "crew";

export function hubPerson(role: string, name: string, company: string) {
  const labels: Record<string, string> = {
    admin: "VRTSync Staff",
    property_manager: "Property Manager",
    contractor_manager: "Account Manager",
    hoa_admin: "HOA Admin",
    hoa_member: "Board Member",
    contractor: "Crew Supervisor",
  };
  const crew = role === "contractor";
  return { name: crew ? company + " crew" : name, roleLabel: labels[role] ?? "User", crew };
}
export function seesHubPhoto(v: HubViewer, item: HubItem, events: HubEvent[], kind: string) {
  return (
    kind === "item_photo" ||
    (kind === "completion_photo" &&
      (v.former
        ? events.some((e) => e.kind === "completed" || e.kind === "crew_done")
        : !!item.completedAt || ["completed", "work_done"].includes(item.status)))
  );
}

type Key = HubChange["key"];
type DecisionContext = { limit: number; crewFeatures: boolean };
export function hubAccess(a: Actor, communityId: string, member: boolean) {
  return (
    a.role === "admin" ||
    (a.role === "hoa_admin" || a.role === "hoa_member" ? a.hoaCommunityId === communityId : member)
  );
}
/**
 * Needs an unaliased `communities` in the query.
 * The limit used to decide who approves. With no active Property Manager on the property nobody could
 * approve a price at or under the limit, so every price goes to the HOA Admin.
 */
export const decisionLimit = () =>
  sql<number>`(case when exists (select 1 from community_members pm_m join users pm_u on pm_u.id=pm_m.user_id
 where pm_m.community_id=communities.id and pm_u.role='property_manager' and pm_u.is_active) then communities.approval_limit_cents else 0 end)`.mapWith(
    Number,
  );
export const canChangeHubItem = (v: HubViewer) => !v.former;
export const canStartHubFollowUp = (v: HubViewer | null) => !!v && !v.former && canCreateHubItem(v);
export const hubRouter = (v: HubViewer) => ["staff", "pm", "hoa_admin"].includes(v.kind);
export const isHubCrew = (u: User | undefined, member: boolean, i: HubItem) =>
  !!u?.isActive && member && u.role === "contractor" && u.companyId === i.contractorCompanyId;
export function hubAuthorizer(u: Actor, member: boolean, communityId: string, over?: boolean) {
  return (
    (over !== false && u.role === "hoa_admin" && u.hoaCommunityId === communityId) ||
    (over !== true && u.role === "property_manager" && member)
  );
}
export const canAnswerHub = (v: HubViewer, id: string) => v.userId === id && canSeeReopenDeadline(v);
export function hubDenial(k: Key, v: HubViewer, i: HubItem, c: DecisionContext) {
  const hoa = canSeeReopenDeadline(v),
    am = v.kind === "am" && !v.former && v.companyId === i.contractorCompanyId,
    own = i.createdSide === "hoa" ? hoa : am,
    extra = i.type === "extra_work",
    over = flow.overLimit(i, c.limit);
  const ack = "Only the contractor's Account Manager acknowledges.";
  switch (k) {
    case "route":
    case "reroute":
    case "handled_outside":
      return hubRouter(v) ? null : "Only the Property Manager, HOA Admin or VRTSync staff choose the contractor.";
    case "not_ours":
      return am ? null : "Only the contractor's Account Manager can send it back.";
    case "acknowledge":
    case "plan":
      return am ? null : ack;
    case "assign_crew":
      return !am ? ack : c.crewFeatures ? null : "Crew features aren't on for your company.";
    case "send_price":
      return am && extra && !i.approvedAt ? null : "Only the contractor's Account Manager sends prices.";
    case "screen":
      return v.kind === "pm" ? null : "Only the Property Manager reviews the price for the HOA Admin.";
    case "approve":
    case "decline":
      return v.kind === (over ? "hoa_admin" : "pm")
        ? null
        : over
          ? c.limit
            ? `Over the ${money(c.limit)} limit, the HOA Admin decides.`
            : "The HOA Admin decides every price on this property."
          : "At or under the limit, the Property Manager decides.";
    case "override":
      return v.kind === "staff" ? null : "Only VRTSync staff can record an override.";
    case "crew_done":
      return v.kind === "crew" && extra ? null : "Only assigned crew can mark work done.";
    case "complete":
      return am || (!extra && v.kind === "crew") ? null : "Only the contractor marks work completed.";
    case "reopen":
      return hoa ? null : "Only the Property Manager or HOA Admin can reopen.";
    case "cancel":
      return own &&
        (!am || !extra || (!i.approvedAt && ["submitted", "acknowledged", "price_sent"].includes(i.status)))
        ? null
        : "Only the side that sent it can cancel it.";
    case "add_item_photos":
      return own || v.kind === "staff"
        ? null
        : "Photos on the item come from the side that sent it. Add yours in the conversation.";
  }
}
export function canPlanOnAcknowledgement(i: HubItem) {
  return i.type === "service_request" || flow.acknowledgeTarget(i) === "approved";
}
export function hubMoment(k: Key, i: HubItem, c: DecisionContext, now: Date, revise = false) {
  if (k === "plan" || k === "assign_crew")
    return i.status === "approved" || (i.type === "service_request" && i.status === "acknowledged");
  if (k === "add_item_photos") return !flow.isFinished(i);
  if (k === "screen" && (i.screenedAt || i.approvedAt || i.declinedAt)) return false;
  return flow.canTransition(
    k === "override" ? "approve" : k === "decline" ? (revise ? "ask_revision" : "decline_close") : k,
    i,
    now,
    c.limit,
  );
}
export function actionsFor(v: HubViewer, i: HubItem, c: DecisionContext, now: Date) {
  const actions: { key: Key | "follow_up"; label: string; style: "primary" | "secondary" | "danger" | "menu" }[] =
    [];
  function add(key: Key, label: string, style: (typeof actions)[number]["style"] = "primary") {
    if (!hubDenial(key, v, i, c) && hubMoment(key, i, c, now)) actions.push({ key, label, style });
  }
  if (v.former || v.kind === "board") return actions;
  if (canSeeReopenDeadline(v) && flow.isClosed(i, now))
    actions.push({ key: "follow_up", label: "Start a follow-up", style: "secondary" });
  add("route", "Send to a contractor");
  add("approve", "Approve " + money(i.priceCents ?? 0));
  add("decline", "Decline", "secondary");
  add("screen", "Review the price");
  add("reopen", "Reopen", "secondary");
  const priceFirst = i.type === "extra_work" && i.priceCents == null && !i.approvedAt;
  add("send_price", i.priceCents != null ? "Change price" : "Send a price", priceFirst ? "primary" : "secondary");
  add("acknowledge", "Acknowledge", priceFirst ? "secondary" : "primary");
  add("complete", i.status === "work_done" ? "Add the invoice" : "Mark completed");
  add("crew_done", "Mark done");
  if (i.type === "service_request" || i.status === "approved") {
    add("plan", i.plannedDate ? "Change the date" : "Set the date", "secondary");
    add("assign_crew", "Assign crew", "secondary");
  }
  add("override", "Staff override", "danger");
  add("not_ours", "Not our job", "menu");
  add("reroute", "Change contractor", "menu");
  add("handled_outside", "Handled outside VRTSync", "menu");
  add("cancel", "Cancel", "menu");
  return actions;
}

import type { HubMessage, HubFile } from "@workspace/db";
export const messageLane = (m: HubMessage) => (m.lane === "company" ? `company:${m.laneCompanyId}` : m.lane);
export const hubSupport = (v: HubViewer) => v.kind === "staff";
export function validHubLane(key: string, ids: string[]) {
  return key === "everyone" || key === "board" || (/^company:[^:]+$/.test(key) && ids.includes(key.slice(8)));
}
export function laneWriteReason(v: HubViewer, key: string) {
  if (canWriteLane(v, key)) return null;
  if (v.former) return "You were taken off this item.";
  if (v.kind === "board") return "Board Members write in Board only.";
  if (hubSupport(v)) return "VRTSync staff post in Everyone only.";
  return "You can read this lane but not write in it.";
}
export function canTagCrew(v: HubViewer, key: string, features: boolean) {
  return features && v.kind === "am" && !!v.companyId && !v.former && key === `company:${v.companyId}`;
}
export function canEditMessage(v: HubViewer, m: HubMessage, i: HubItem, now: Date) {
  return (
    !flow.isFinished(i) &&
    !m.deletedAt &&
    !hubSupport(v) &&
    canWriteLane(v, messageLane(m)) &&
    m.authorUserId === v.userId &&
    +now - +m.createdAt <= 600000
  );
}
export function canDeleteMessage(v: HubViewer, m: HubMessage, i: HubItem, now: Date) {
  const lane = messageLane(m);
  if (flow.isFinished(i) || m.deletedAt || hubSupport(v) || !canWriteLane(v, lane)) return false;
  return (
    canEditMessage(v, m, i, now) ||
    v.kind === "pm" ||
    v.kind === "hoa_admin" ||
    (v.kind === "am" && m.lane === "company")
  );
}
export function canReadFile(v: HubViewer, f: HubFile, i: HubItem, m?: HubMessage | null) {
  if (f.itemId !== i.id || !withinCutoff(v, f.createdAt)) return false;
  switch (f.kind) {
    case "message_photo":
      if (!m || m.id !== f.messageId || m.itemId !== i.id || !withinCutoff(v, m.createdAt)) return false;
      if (m.deletedAt) return hubSupport(v);
      if (v.kind === "crew") return m.crewVisible && m.lane === "company" && m.laneCompanyId === v.companyId;
      return seesLane(v, messageLane(m));
    case "override_proof":
      return ["staff", "pm", "hoa_admin", "board"].includes(v.kind);
    case "quote_pdf":
    case "invoice_pdf":
    case "outside_pdf":
      return seesPrices(v);
    case "item_photo":
    case "completion_photo":
    case "reopen_photo":
    case "outside_photo":
      return true;
    default:
      return false;
  }
}
