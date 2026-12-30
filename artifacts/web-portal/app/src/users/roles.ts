export type UserRoleKey =
  | "admin"
  | "map_creator"
  | "contractor_manager"
  | "contractor"
  | "property_manager"
  | "hoa_admin"
  | "hoa_member"
  | "client_admin"
  | "commercial_viewer";

export interface RoleMeta {
  key: UserRoleKey;
  side: "VRTSync team" | "Contractor company" | "Management company" | "HOA" | "Commercial client";
  who: string;
  belongsTo: string;
  properties: string;
  sees: string;
  does: string;
  signsIn: string;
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
  "commercial_viewer",
] as const;

export const COMMERCIAL_ROLES: ReadonlySet<string> = new Set([
  "client_admin",
  "commercial_viewer",
]);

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
    belongsTo: "None",
    properties: "Every property, automatically",
    sees: "Everything, including prices",
    does: "Everything",
    signsIn: "Web app",
  },
  map_creator: {
    key: "map_creator",
    side: "VRTSync team",
    who: "Mapping staff who build community maps.",
    belongsTo: "None",
    properties: "Every property, automatically",
    sees: "Maps and assets",
    does: "Draws maps and assets; uses the phone app only",
    signsIn: "Phone app only",
  },
  contractor_manager: {
    key: "contractor_manager",
    side: "Contractor company",
    who: "Office person at a landscaping or tree company.",
    belongsTo: "Contractor company (required)",
    properties: "The properties you give them",
    sees: "Their company's work, schedules, invoices and prices",
    does: "Marks work done and sends invoices",
    signsIn: "Web app and phone",
    worksForHelp: "Account Managers must belong to a contractor company so they see their company's work and invoices.",
  },
  contractor: {
    key: "contractor",
    side: "Contractor company",
    who: "Field lead for a contractor company.",
    belongsTo: "Contractor company",
    properties: "The properties you give them",
    sees: "Their tasks and schedules. Never prices.",
    does: "Completes tasks and marks services done",
    signsIn: "Web app and phone",
    worksForHelp: "Linking a contractor company lets Account Managers at the same company assign tasks to this person.",
  },
  property_manager: {
    key: "property_manager",
    side: "Management company",
    who: "Manages HOAs for a management company.",
    belongsTo: "Management company (optional)",
    properties: "The properties you give them",
    sees: "Everything at their properties, including prices",
    does: "Creates tasks, approves work, manages HOA users",
    signsIn: "Web app and phone",
    worksForHelp: "Optional. Add a management company if you want to group Property Managers by firm.",
  },
  hoa_admin: {
    key: "hoa_admin",
    side: "HOA",
    who: "The main contact for one HOA.",
    belongsTo: "None",
    properties: "Exactly one property",
    sees: "Their property: map, schedule (with contract prices), documents",
    does: "Sends requests, manages their board members",
    signsIn: "Web app and phone",
    worksForHelp: "Each HOA can have one HOA Admin. They can submit requests and manage their board members.",
  },
  hoa_member: {
    key: "hoa_member",
    side: "HOA",
    who: "Board member of one HOA.",
    belongsTo: "None",
    properties: "Exactly one property",
    sees: "Their property, read-only, including contract prices",
    does: "Views only",
    signsIn: "Web app and phone",
    worksForHelp: "Each HOA can have 4 Board Members, or the number set in its Settings. They have read-only access to their property.",
  },
  client_admin: {
    key: "client_admin",
    side: "Commercial client",
    who: "Runs facilities for a commercial client with many locations.",
    belongsTo: "Commercial client (required)",
    properties: "All of their commercial client's locations",
    sees: "Their locations, maps, water savings and work orders",
    does: "Sends, approves and declines work orders; manages location groups",
    signsIn: "Web portfolio",
    worksForHelp: "Commercial Managers see all of the client's locations and handle its work orders.",
  },
  commercial_viewer: {
    key: "commercial_viewer",
    side: "Commercial client",
    who: "Someone at a commercial client who only needs to look.",
    belongsTo: "Commercial client (required)",
    properties: "All of their commercial client's locations",
    sees: "Everything a Commercial Manager sees",
    does: "Views only: no work orders, comments, photos or edits",
    signsIn: "Web portfolio",
    worksForHelp: "Viewers see everything a Commercial Manager sees, but can't send, approve or change anything.",
  },
};

export type CapabilityCell = true | "never" | string | null;

export interface CapabilityRow {
  label: string;
  values: Partial<Record<UserRoleKey, CapabilityCell>>;
}

export const CAPABILITIES: readonly CapabilityRow[] = [
  {
    label: "Sees every property",
    values: { admin: true, map_creator: true },
  },
  {
    label: "Sees commercial locations",
    values: {
      admin: true,
      client_admin: "Their own",
      commercial_viewer: "Their own",
    },
  },
  {
    label: "Sees contract prices",
    values: {
      admin: true,
      contractor_manager: true,
      contractor: "never",
      property_manager: true,
      hoa_admin: true,
      hoa_member: true,
    },
  },
  {
    label: "Marks services done",
    values: {
      admin: true,
      contractor_manager: "Own company",
      contractor: "Own company",
    },
  },
  {
    label: "Edits contracts and schedules",
    values: { admin: true },
  },
  {
    label: "Creates tasks or requests",
    values: {
      admin: true,
      contractor_manager: "Own company",
      property_manager: "Tasks",
      hoa_admin: "Requests",
      client_admin: "Work orders",
    },
  },
  {
    label: "Manages people",
    values: {
      admin: "Everyone",
      property_manager: "HOA people",
      hoa_admin: "Their board",
    },
  },
  {
    label: "Draws maps and assets",
    values: { admin: true, map_creator: true },
  },
  {
    label: "Read-only",
    values: { hoa_member: true, commercial_viewer: true },
  },
] as const;

export const PROPERTY_ASSIGNABLE_ROLES: ReadonlySet<string> = new Set([
  "contractor",
  "contractor_manager",
  "property_manager",
]);

export function roleColorVar(role: string): string {
  return `var(--role-${role}, var(--vrt-c-neutral))`;
}
