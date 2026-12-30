import { roleLabel } from "@workspace/roles";
import { COMMERCIAL_ROLES, PROPERTY_ASSIGNABLE_ROLES, ROLE_ORDER, type UserRoleKey } from "./roles";

export interface PropertyRef {
  id: string;
  name: string;
}

export interface OverviewUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRoleKey;
  isActive: boolean;
  createdAt: string | null;
  mustChangePassword: boolean;
  hasEmail: boolean;
  companyId: string | null;
  companyName: string | null;
  hoaCommunityId: string | null;
  hoaCommunityName: string | null;
  organizationId: string | null;
  organizationName: string | null;
  properties: PropertyRef[];
  propertyCount: number;
}

export interface OverviewCompany {
  crewFeatures: boolean;
  crewFeaturesRequestedAt: string|null;
  crewFeaturesRequestedByName: string|null;
  id: string;
  name: string;
  kind: "contractor" | "management_company";
  isActive: boolean;
  userCount: number;
  activeUserCount?: number;
  currentContractCount?: number;
}

export interface OverviewOrganization {
  id: string;
  name: string;
}

export interface UsersOverview {
  users: OverviewUser[];
  companies: OverviewCompany[];
  organizations: OverviewOrganization[];
  communities: (PropertyRef & { boardMemberLimit: number })[];
}

export type AttentionAction =
  | { kind: "give_properties"; userId: string }
  | { kind: "open_user"; userId: string }
  | { kind: "filter_no_email" }
  | { kind: "filter_must_change_password" }
  | { kind: "add_user" };

export interface UsersAttentionItem {
  id: string;
  kind: "no_properties" | "shared_login" | "no_email" | "must_change_password" | "test_login" | "missing_roles";
  title: string;
  detail: string;
  buttonLabel: string;
  action: AttentionAction;
}

export interface UserFilters {
  role: UserRoleKey | "";
  /** Prefixed with "company:" or "org:" or "" */
  orgFilter: string;
  propertyId: string;
  status: "active" | "deactivated" | "all";
  search: string;
  noEmailOnly: boolean;
  mustChangePasswordOnly: boolean;
}

export const DEFAULT_FILTERS: UserFilters = {
  role: "",
  orgFilter: "",
  propertyId: "",
  status: "active",
  search: "",
  noEmailOnly: false,
  mustChangePasswordOnly: false,
};

export const SHARED_LOGIN_ROLES: ReadonlySet<string> = new Set([
  "contractor",
  "contractor_manager",
  "client_admin",
  "commercial_viewer",
]);

export function isSharedLogin(user: OverviewUser): boolean {
  return user.isActive && !user.hasEmail && SHARED_LOGIN_ROLES.has(user.role);
}

function joinListOr(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  if (items.length === 2) return `${items[0]} or ${items[1]}`;
  return `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}`;
}

export function attentionItems(overview: UsersOverview): UsersAttentionItem[] {
  const active = overview.users.filter((u) => u.isActive);
  const items: UsersAttentionItem[] = [];

  // 1. No properties
  for (const u of active) {
    if (PROPERTY_ASSIGNABLE_ROLES.has(u.role) && u.propertyCount === 0) {
      items.push({
        id: `no-props-${u.id}`,
        kind: "no_properties",
        title: `${u.displayName} has no properties`,
        detail: "They can sign in but see nothing. Give them the properties they work on.",
        buttonLabel: "Give properties",
        action: { kind: "give_properties", userId: u.id },
      });
    }
  }

  // 2. Shared login
  for (const u of active) {
    if (isSharedLogin(u)) {
      const owner = u.companyName ?? u.organizationName ?? u.displayName;
      items.push({
        id: `shared-${u.id}`,
        kind: "shared_login",
        title: `One login is shared by ${owner}`,
        detail: `"${u.username}" is named after the company, not a person. Give each person their own login so you can tell who did what, then deactivate this one.`,
        buttonLabel: "Review",
        action: { kind: "open_user", userId: u.id },
      });
    }
  }

  // 3. No email (grouped)
  const noEmail = active.filter((u) => !u.hasEmail);
  if (noEmail.length > 0) {
    const names = noEmail.map((u) => u.username).join(", ");
    items.push({
      id: "no-email",
      kind: "no_email",
      title: noEmail.length === 1
        ? "1 person signs in with a username, not an email"
        : `${noEmail.length} people sign in with a username, not an email`,
      detail: `${names}. Add an email when you next edit them.`,
      buttonLabel: "Show them",
      action: { kind: "filter_no_email" },
    });
  }

  // 4. Waiting to choose a password (grouped)
  const waitingPw = active.filter((u) => u.mustChangePassword);
  if (waitingPw.length > 0) {
    items.push({
      id: "waiting-password",
      kind: "must_change_password",
      title: waitingPw.length === 1
        ? "1 person hasn't chosen their password yet"
        : `${waitingPw.length} people haven't chosen their password yet`,
      detail: waitingPw.map((u) => u.displayName).join(", "),
      buttonLabel: "Show them",
      action: { kind: "filter_must_change_password" },
    });
  }

  // 5. Test logins
  for (const u of active) {
    if (u.username.toLowerCase().endsWith(".test")) {
      items.push({
        id: `test-login-${u.id}`,
        kind: "test_login",
        title: "A test login is active",
        detail: `${u.username} was made for testing. Deactivate it when testing is done.`,
        buttonLabel: "Open",
        action: { kind: "open_user", userId: u.id },
      });
    }
  }

  // 6. Roles nobody holds
  const heldRoles = new Set<string>(active.map((u) => u.role));
  const missingRoles = ROLE_ORDER.filter((r) => !heldRoles.has(r));
  if (missingRoles.length > 0) {
    const labels = missingRoles.map((r) => roleLabel(r));
    items.push({
      id: "missing-roles",
      kind: "missing_roles",
      title: `Nobody is ${article(labels[0])} ${joinListOr(labels)} yet`,
      detail: "Add one when that customer is ready.",
      buttonLabel: "Add user",
      action: { kind: "add_user" },
    });
  }

  return items;
}

export function article(label: string): "a" | "an" {
  return /^(?:[aeiou]|hoa\b)/i.test(label.trim()) ? "an" : "a";
}

const ROLE_RANK = new Map<string, number>(ROLE_ORDER.map((r, i) => [r, i]));

export function sortUsers(list: OverviewUser[]): OverviewUser[] {
  return [...list].sort((a, b) => {
    const ra = ROLE_RANK.get(a.role) ?? 999;
    const rb = ROLE_RANK.get(b.role) ?? 999;
    if (ra !== rb) return ra - rb;
    return a.displayName.localeCompare(b.displayName, undefined, { sensitivity: "base" });
  });
}

export function filterUsers(list: OverviewUser[], f: UserFilters): OverviewUser[] {
  const q = f.search.trim().toLowerCase();
  const matched = list.filter((u) => {
    if (f.status === "active" && !u.isActive) return false;
    if (f.status === "deactivated" && u.isActive) return false;
    if (f.role && u.role !== f.role) return false;
    if (f.noEmailOnly && u.hasEmail) return false;
    if (f.mustChangePasswordOnly && !u.mustChangePassword) return false;
    if (f.orgFilter) {
      if (f.orgFilter.startsWith("company:")) {
        if (u.companyId !== f.orgFilter.slice("company:".length)) return false;
      } else if (f.orgFilter.startsWith("org:")) {
        if (u.organizationId !== f.orgFilter.slice("org:".length)) return false;
      }
    }
    if (f.propertyId) {
      const seesAll = u.role === "admin" || u.role === "map_creator";
      const hasHoa = u.hoaCommunityId === f.propertyId;
      const hasAssigned = u.properties.some((p) => p.id === f.propertyId);
      if (!seesAll && !hasHoa && !hasAssigned) return false;
    }
    if (q) {
      const hay = `${u.displayName} ${u.username}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  return sortUsers(matched);
}

export function allowedRoleTargets(user: Pick<OverviewUser, "id" | "role">, meId: string): UserRoleKey[] {
  if (user.id === meId) return [];
  if (COMMERCIAL_ROLES.has(user.role)) {
    return user.role === "client_admin" ? ["commercial_viewer"] : ["client_admin"];
  }
  return ROLE_ORDER.filter((r) => r !== user.role && !COMMERCIAL_ROLES.has(r));
}

export interface PropertiesDisplay {
  primary: string;
  secondary?: string;
  amber?: boolean;
}

export function propertiesLabel(user: OverviewUser): PropertiesDisplay {
  if (user.role === "admin" || user.role === "map_creator") {
    return { primary: "All properties", secondary: "Automatic for this role" };
  }
  if (user.role === "hoa_admin" || user.role === "hoa_member") {
    return { primary: user.hoaCommunityName ?? "None yet" };
  }
  if (COMMERCIAL_ROLES.has(user.role)) {
    return { primary: user.organizationName ? `${user.organizationName} locations` : "Commercial client locations" };
  }
  if (user.propertyCount === 0) {
    return { primary: "None yet", secondary: "Can't see anything", amber: true };
  }
  if (user.propertyCount === 1) {
    return { primary: user.properties[0]?.name ?? "1 property" };
  }
  const firstTwo = user.properties.slice(0, 2).map((p) => p.name).join(", ");
  return {
    primary: `${user.propertyCount} properties`,
    secondary: firstTwo,
  };
}

export function formatAddedDate(iso: string | null): string {
  if (!iso) return "Not known";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Not known";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

const AVATAR_PALETTE = [
  "#0C1D31",
  "#1d4ed8",
  "#0f766e",
  "#6d28d9",
  "#b45309",
  "#047857",
  "#475569",
  "#be123c",
];

export function avatarColor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) {
    h = ((h << 5) - h + id.charCodeAt(i)) | 0;
  }
  return AVATAR_PALETTE[Math.abs(h) % AVATAR_PALETTE.length];
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function checkPasswordClient(password: string, email: string): {
  lengthOk: boolean;
  notEmailOk: boolean;
} {
  const lengthOk = password.length >= 12 && password.length <= 200;
  const trimmedEmail = email.trim().toLowerCase();
  const notEmailOk = password.length > 0 && (!trimmedEmail || password.toLowerCase() !== trimmedEmail);
  return { lengthOk, notEmailOk };
}

const WORDS: readonly string[] = [
  "acorn", "alder", "amber", "aspen", "basin", "birch", "bluff", "boulder",
  "brook", "canyon", "cedar", "chalk", "cinder", "clover", "cobble", "copper",
  "creek", "crest", "cypress", "delta", "drift", "dune", "elm", "ember",
  "fern", "field", "flint", "forest", "frost", "garden", "glade", "granite",
  "gravel", "grove", "harbor", "hazel", "heath", "hollow", "juniper", "larch",
  "laurel", "ledge", "linden", "maple", "marsh", "meadow", "mesa", "moss",
  "oak", "orchard", "pebble", "pine", "plain", "poplar", "prairie", "quartz",
  "ridge", "river", "sage", "slate", "spruce", "stone", "summit", "willow",
];

export function generatePassword(): string {
  const buf = new Uint32Array(4);
  crypto.getRandomValues(buf);
  const w1 = WORDS[buf[0] % WORDS.length];
  const w2 = WORDS[buf[1] % WORDS.length];
  const w3 = WORDS[buf[2] % WORDS.length];
  const num = String(100 + (buf[3] % 900));
  return `${w1}-${w2}-${w3}-${num}`;
}

export function companyPropertiesUnion(users: OverviewUser[], companyId: string): string[] {
  const set = new Set<string>();
  for (const u of users) {
    if (u.isActive && u.companyId === companyId) {
      for (const p of u.properties) set.add(p.id);
    }
  }
  return [...set];
}

export function hoaSlotUsage(users: OverviewUser[], communityId: string): {
  admin: OverviewUser | null;
  memberCount: number;
} {
  let admin: OverviewUser | null = null;
  let memberCount = 0;
  for (const u of users) {
    if (!u.isActive || u.hoaCommunityId !== communityId) continue;
    if (u.role === "hoa_admin" && !admin) admin = u;
    if (u.role === "hoa_member") memberCount++;
  }
  return { admin, memberCount };
}

export function firstName(displayName: string): string {
  const trimmed = displayName.trim();
  if (!trimmed) return "them";
  return trimmed.split(/\s+/)[0];
}

export type UsersTab = "users" | "companies" | "roles";

export function tabFromSearch(search: string): UsersTab {
  const raw = new URLSearchParams(search).get("tab");
  if (raw === "companies" || raw === "roles") return raw;
  return "users";
}

export type CompanyListKind = "contractor" | "management_company" | "organization";

export interface CompanyListItem {
  id: string;
  name: string;
  kind: CompanyListKind;
  isActive: boolean;
  userCount: number;
  activeUserCount?: number;
  currentContractCount?: number;
}

export interface CompanyAvatar {
  id: string;
  name: string;
  initials: string;
  color: string;
}

export interface CompanyStats {
  activeUsers: OverviewUser[];
  inactiveUsers: OverviewUser[];
  /** Union of active users' properties sorted by name; null for client organizations. */
  properties: PropertyRef[] | null;
  avatars: CompanyAvatar[];
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function companyStats(overview: UsersOverview, companyOrOrgId: string): CompanyStats {
  const isOrg = overview.organizations.some((o) => o.id === companyOrOrgId);
  const matching = overview.users.filter((u) =>
    isOrg ? u.organizationId === companyOrOrgId : u.companyId === companyOrOrgId,
  );
  const activeUsers = sortUsers(matching.filter((u) => u.isActive));
  const inactiveUsers = sortUsers(matching.filter((u) => !u.isActive));

  let properties: PropertyRef[] | null = null;
  if (!isOrg) {
    const byId = new Map<string, PropertyRef>();
    for (const u of activeUsers) {
      for (const p of u.properties) {
        if (!byId.has(p.id)) byId.set(p.id, p);
      }
    }
    properties = [...byId.values()].sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
    );
  }

  const avatars: CompanyAvatar[] = activeUsers.map((u) => ({
    id: u.id,
    name: u.displayName || u.username,
    initials: initialsOf(u.displayName || u.username),
    color: avatarColor(u.id),
  }));

  return { activeUsers, inactiveUsers, properties, avatars };
}

const KIND_RANK: Record<CompanyListKind, number> = {
  contractor: 0,
  management_company: 1,
  organization: 2,
};

export function companyKindLabel(kind: CompanyListKind): string {
  if (kind === "contractor") return "Contractor company";
  if (kind === "management_company") return "Management company";
  return "Commercial client";
}

export function listCompaniesAndOrgs(
  overview: UsersOverview,
  kindFilter: CompanyListKind | "" = "",
  showInactive = false,
): CompanyListItem[] {
  const items: CompanyListItem[] = [
    ...overview.companies.map((c) => ({
      id: c.id,
      name: c.name,
      kind: c.kind as CompanyListKind,
      isActive: c.isActive,
      userCount: c.userCount,
      activeUserCount: c.activeUserCount,
      currentContractCount: c.currentContractCount,
    })),
    ...overview.organizations.map((o) => ({
      id: o.id,
      name: o.name,
      kind: "organization" as const,
      isActive: true,
      userCount: overview.users.filter((u) => u.organizationId === o.id).length,
    })),
  ];

  return items
    .filter((item) => {
      if (!showInactive && !item.isActive) return false;
      if (kindFilter && item.kind !== kindFilter) return false;
      return true;
    })
    .sort((a, b) => {
      const ka = KIND_RANK[a.kind];
      const kb = KIND_RANK[b.kind];
      if (ka !== kb) return ka - kb;
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    });
}
