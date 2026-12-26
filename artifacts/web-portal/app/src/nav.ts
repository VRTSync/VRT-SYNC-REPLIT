import type { IconName } from "./shell/icons";

export interface NavItem { label: string; icon: IconName; href: string; app?: boolean; badgeKey?: "synchub" }
export interface NavGroup { heading?: string; items: NavItem[] }

const dash: NavItem = { label: "Dashboard", icon: "grid", href: "/", app: true };
const schedule: NavItem = { label: "Schedule", icon: "calendar", href: "/schedule", app: true };
const hub: NavItem = { label: "SyncHub", icon: "hub", href: "/synchub", app: true };
// Staff and Board Members never have anything waiting on them, so their link has no badge.
const hubCounted: NavItem = { ...hub, badgeKey: "synchub" };

function admin(): NavGroup[] {
  const b = "/web/admin";
  return [
    { heading: "Overview", items: [dash, schedule, hub] },
    { heading: "Communities", items: [
      { label: "Communities", icon: "building", href: b + "/communities" },
      { label: "Commercial Clients", icon: "briefcase", href: b + "/organizations" },
    ] },
    { heading: "People", items: [
      { label: "Users", icon: "users", href: "/users", app: true },
      { label: "Contacts", icon: "contact", href: b + "/contacts" },
    ] },
    { heading: "Contracts and billing", items: [
      { label: "Contracts", icon: "file", href: b + "/contracts" },
      { label: "Invoices", icon: "dollar", href: b + "/invoices" },
      { label: "Reports", icon: "bar", href: b + "/reports" },
      { label: "SyncHub reports", icon: "hub", href: "/synchub/reports", app: true },
    ] },
    { heading: "Setup", items: [
      { label: "Templates", icon: "template", href: b + "/templates" },
      { label: "Asset Types", icon: "layers", href: b + "/asset-types" },
      { label: "Xeriscape Planner", icon: "leaf", href: b + "/xeriscape-planner" },
    ] },
    { heading: "Data", items: [
      { label: "Data Import", icon: "database", href: b + "/imports/seed" },
      { label: "Exports", icon: "download", href: b + "/exports" },
    ] },
  ];
}

const it = (base: string, label: string, icon: IconName, path: string): NavItem => ({ label, icon, href: base + path });

export function navFor(role: string): NavGroup[] {
  switch (role) {
    case "admin": return admin();
    case "property_manager": { const b = "/web/pm"; return [{ items: [dash, schedule, hubCounted,
      it(b, "Tasks", "check", "/tasks"), it(b, "Map", "map", "/map"), it(b, "Invoices", "dollar", "/invoices"),
      it(b, "Documents", "file", "/documents"), it(b, "Reports", "bar", "/reports"), it(b, "Users", "users", "/users"),
      it(b, "Contacts", "contact", "/contacts")] }]; }
    case "hoa_admin": { const b = "/web/hoa"; return [{ items: [dash, schedule, hubCounted,
      it(b, "Tasks", "check", "/tasks"), it(b, "Requests", "inbox", "/requests"), it(b, "Map", "map", "/map"),
      it(b, "Invoices", "dollar", "/invoices"), it(b, "Documents", "file", "/documents"), it(b, "Reports", "bar", "/reports"),
      it(b, "Users", "users", "/users"), it(b, "Contacts", "contact", "/contacts")] }]; }
    case "hoa_member": { const b = "/web/hoa"; return [{ items: [dash, schedule, hub,
      it(b, "Requests", "inbox", "/requests"), it(b, "Map", "map", "/map"), it(b, "Invoices", "dollar", "/invoices"),
      it(b, "Documents", "file", "/documents"), it(b, "Reports", "bar", "/reports"), it(b, "Contacts", "contact", "/contacts")] }]; }
    case "contractor_manager": { const b = "/web/contractor"; return [{ items: [dash, schedule, hubCounted,
      it(b, "Tasks", "check", "/tasks"), it(b, "Map", "map", "/map")] }]; }
    case "contractor": { const b = "/web/contractor"; return [{ items: [dash, { ...hubCounted, label: "My work" },
      it(b, "My Tasks", "check", "/tasks"), it(b, "Map", "map", "/map")] }]; }
    default: return [{ items: [dash] }];
  }
}

export interface PlusAction { hint: string; tone?: "service" | "extra"; label: string; href: string; icon: IconName; app?: boolean }
export function plusActionsFor(role: string): PlusAction[] {
  const work: PlusAction[] = [
    { label: "Service Request", hint: "Covered by the contract, no charge", tone: "service", href: "/synchub?new=service_request", icon: "check", app: true },
    { label: "Extra Work", hint: "A one-time job that needs a price", tone: "extra", href: "/synchub?new=extra_work", icon: "dollar", app: true },
  ];
  switch (role) {
    case "admin": return [
      { label: "Work order", hint: "Pick the property first", href: work[0].href, icon: "file", app: true },
      { label: "User", hint: "Add someone and set their role", href: "/users?add=1", icon: "user", app: true },
      { label: "Community", hint: "Set up a new property", href: "/web/admin/communities?action=new_community", icon: "building" },
    ];
    case "contractor_manager":
    case "property_manager":
    case "hoa_admin": return work;
    default: return [];
  }
}
