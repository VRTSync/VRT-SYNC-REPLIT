import type { Company, HubEvent, HubItem, HubItemCompany } from "@workspace/db";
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
export const canCreateHubItem = (v: HubViewer) => !v.former && ["staff", "pm", "hoa_admin", "am"].includes(v.kind);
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
export function needsMe(v: HubViewer, i: HubItem, limit: number, _now: Date) {
  const no = { needs: false } as const;
  const yes = (reason: string) => ({ needs: true, reason }) as const;
  if (!offersNeedsMe(v)) return no;
  if (v.pendingOverride) return yes("Confirm a staff approval");
  const party = flow.waitingOn(i, limit)?.party;
  if (v.kind === "pm" || v.kind === "hoa_admin") {
    if (party === "routing") return yes("Route it");
    if (i.status === "price_sent" && !i.approvedAt && !i.declinedAt) {
      if (!flow.overLimit(i, limit)) return v.kind === "pm" ? yes("Approve or decline") : no;
      if (v.kind === "hoa_admin") return yes("Approve or decline");
      if (!i.screenedAt) return yes("Screen it for the HOA Admin");
    }
  }
  if (v.kind === "crew" && party === "crew") return yes("Mark it done");
  if (v.kind === "am") {
    if (i.status === "submitted") {
      if (i.revisionRequestedAt && (!i.priceSentAt || i.revisionRequestedAt > i.priceSentAt))
        return yes("Send a new price");
      return yes(flow.isReopened(i) ? "Reopened: acknowledge" : "Acknowledge");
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
      return v.kind === "hoa_admin" ? you : { label: "HOA Admin", tone: "purple" };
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
        : ["completed", "work_done"].includes(item.status)))
  );
}
