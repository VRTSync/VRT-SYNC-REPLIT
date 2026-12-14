export const ROLES = [
  "admin", "property_manager", "hoa_admin", "hoa_member",
  "contractor_manager", "contractor", "client_admin", "commercial_viewer", "map_creator",
] as const;
export type Role = typeof ROLES[number];

export const ROLE_LABELS: Record<Role, string> = {
  admin: "VRTSync Staff",
  property_manager: "Property Manager",
  hoa_admin: "HOA Admin",
  hoa_member: "Board Member",
  contractor_manager: "Account Manager",
  contractor: "Crew Supervisor",
  client_admin: "Commercial Manager",
  commercial_viewer: "Commercial Viewer",
  map_creator: "Map Creator",
};

export function roleLabel(role: string | null | undefined): string {
  return role && Object.hasOwn(ROLE_LABELS, role)
    ? ROLE_LABELS[role as Role] : "User";
}
