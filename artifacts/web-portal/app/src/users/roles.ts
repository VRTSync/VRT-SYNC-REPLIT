export type UserRoleKey =
  | "admin"
  | "map_creator"
  | "contractor_manager"
  | "contractor"
  | "property_manager"
  | "hoa_admin"
  | "hoa_member"
  | "client_admin";

export interface RoleMeta {
  key: UserRoleKey;
  side: "VRTSync team" | "Contractor company" | "Management company" | "HOA" | "Commercial client";
  who: string;
  sees: string;
  worksForHelp?: string;
}

export const ROLE_ORDER: readonly UserRoleKey[] = [
  "admin",
  "map_creator",
  "contractor_manager",
  "contractor",
  "property_manager",
  "hoa_admin",
  "hoa_member",
  "client_admin",
] as const;

export const ROLE_SIDE_ORDER = [
  "VRTSync team",
  "Contractor company",
  "Management company",
  "HOA",
  "Commercial client",
] as const;

export const ROLE_META: Record<UserRoleKey, RoleMeta> = {
  admin: {
    key: "admin",
    side: "VRTSync team",
    who: "People who run VRTSync.",
    sees: "Everything, including prices",
  },
  map_creator: {
    key: "map_creator",
    side: "VRTSync team",
    who: "Mapping staff who build community maps.",
    sees: "Maps and assets",
  },
  contractor_manager: {
    key: "contractor_manager",
    side: "Contractor company",
    who: "Office person at a landscaping or tree company.",
    sees: "Their company's work, schedules, invoices and prices",
    worksForHelp: "Account Managers must belong to a contractor company so they see their company's work and invoices.",
  },
  contractor: {
    key: "contractor",
    side: "Contractor company",
    who: "Field lead for a contractor company.",
    sees: "Their tasks and schedules. Never prices.",
    worksForHelp: "Linking a contractor company lets Account Managers at the same company assign tasks to this person.",
  },
  property_manager: {
    key: "property_manager",
    side: "Management company",
    who: "Manages HOAs for a management company.",
    sees: "Everything at their properties, including prices",
    worksForHelp: "Optional. Add a management company if you want to group Property Managers by firm.",
  },
  hoa_admin: {
    key: "hoa_admin",
    side: "HOA",
    who: "The main contact for one HOA.",
    sees: "Their property: map, schedule (with contract prices), documents",
    worksForHelp: "Each HOA can have one HOA Admin. They can submit requests and manage their board members.",
  },
  hoa_member: {
    key: "hoa_member",
    side: "HOA",
    who: "Board member of one HOA.",
    sees: "Their property, read-only, including contract prices",
    worksForHelp: "Each HOA can have up to 4 Board Members. They have read-only access to their property.",
  },
  client_admin: {
    key: "client_admin",
    side: "Commercial client",
    who: "A commercial client with many locations.",
    sees: "Their locations and work orders",
    worksForHelp: "They will automatically see every location belonging to this organization.",
  },
};

export const PROPERTY_ASSIGNABLE_ROLES: ReadonlySet<string> = new Set([
  "contractor",
  "contractor_manager",
  "property_manager",
]);

export function roleColorVar(role: string): string {
  return `var(--role-${role}, var(--vrt-c-neutral))`;
}
