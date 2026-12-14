import type { Actor } from "./actor";
import { isUnassignedHoa } from "./actor";
import { isClientRole } from "../auth";
import { hasFixedInvoiceCompany } from "./billing";
import { canReadCommunitySchedule } from "./schedule";

export type AppDashboardPersona =
  | "staff"
  | "property_manager"
  | "account_manager"
  | "hoa_admin"
  | "board_member"
  | "crew";

export type ScheduleLateWording = "pastWindow" | "overdue";

export type AppDashboardScope =
  | { kind: "denied" }
  | { kind: "all" }
  | { kind: "property"; communityId: string };

/** Map creators and portfolio clients do not have access to the /app dashboard. */
export function canUseAppDashboard(actor: Actor): boolean {
  return actor.role !== "map_creator" && !isClientRole(actor.role);
}

/** HOA roles see a late counted service only after a 7-day grace period; all others see it immediately. */
export function seesScheduleLateAfterDays(actor: Actor): number {
  return actor.role === "hoa_admin" || actor.role === "hoa_member" ? 7 : 0;
}

/** HOA roles see "pastWindow" wording; all other roles see "overdue". */
export function scheduleLateWording(actor: Actor): ScheduleLateWording {
  return actor.role === "hoa_admin" || actor.role === "hoa_member" ? "pastWindow" : "overdue";
}

export function appDashboardPersona(actor: Actor): AppDashboardPersona {
  switch (actor.role) {
    case "admin":
      return "staff";
    case "property_manager":
      return "property_manager";
    case "contractor_manager":
      return "account_manager";
    case "hoa_admin":
      return "hoa_admin";
    case "hoa_member":
      return "board_member";
    case "contractor":
      return "crew";
    default:
      return "crew";
  }
}

export async function appDashboardScope(
  actor: Actor,
  requestedCommunityId?: string,
): Promise<AppDashboardScope> {
  if (!canUseAppDashboard(actor) || isUnassignedHoa(actor)) {
    return { kind: "denied" };
  }
  if (actor.role === "hoa_admin" || actor.role === "hoa_member") {
    return actor.hoaCommunityId
      ? { kind: "property", communityId: actor.hoaCommunityId }
      : { kind: "denied" };
  }
  if (requestedCommunityId) {
    const allowed = await canReadCommunitySchedule(actor, requestedCommunityId);
    return allowed ? { kind: "property", communityId: requestedCommunityId } : { kind: "denied" };
  }
  return { kind: "all" };
}

export function showsAssignedPropertyCount(actor: Actor): boolean {
  return actor.role === "property_manager" || actor.role === "contractor_manager";
}

export function showsPersonCompany(actor: Actor): boolean {
  return actor.role !== "admin" && actor.role !== "hoa_admin" && actor.role !== "hoa_member";
}

export function seesDraftInvoiceNeed(actor: Actor): boolean {
  return hasFixedInvoiceCompany(actor) && !!actor.companyId;
}
