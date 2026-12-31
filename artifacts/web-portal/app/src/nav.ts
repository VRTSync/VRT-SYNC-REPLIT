import type { IconName } from "./shell/icons";

export interface NavItem { label: string; icon: IconName; href: string; app?: boolean; badgeKey?: "synchub" }
export interface NavGroup { heading?: string; items: NavItem[] }

const dash: NavItem = { label: "Dashboard", icon: "grid", href: "/", app: true };
const schedule: NavItem = { label: "Schedule", icon: "calendar", href: "/schedule", app: true };
const hub: NavItem = { label: "SyncHub", icon: "hub", href: "/synchub", app: true };
const propertyMap: NavItem = { label: "Map", icon: "map", href: "/map", app: true };
const water: NavItem = { label: "Water", icon: "water", href: "/water", app: true };
const invoices: NavItem = { label: "Invoices", icon: "dollar", href: "/invoices", app: true };
const documents: NavItem = { label: "Documents", icon: "folder", href: "/documents", app: true };
const contacts: NavItem = { label: "Contacts", icon: "contact", href: "/contacts", app: true };
const people: NavItem = { label: "Users", icon: "users", href: "/users", app: true };
// Staff and Board Members have no waiting badge.
const hubCounted: NavItem = { ...hub, badgeKey: "synchub" };

function admin(): NavGroup[] {
  const b = "/web/admin";
  return [
    { heading: "Overview", items: [{ ...dash, label: "Home" }, {label:"Support",icon:"inbox",href:"/support",app:true}, schedule, hub, propertyMap, water] },
    { heading: "Communities", items: [
      { label: "Communities", icon: "building", href: "/communities", app: true },
      { label: "Commercial Clients", icon: "briefcase", href: b + "/organizations" },
      documents,
    ] },
    { heading: "People", items: [
      { label: "Users", icon: "users", href: "/users", app: true },
      contacts,
    ] },
    { heading: "Contracts and billing", items: [
      { label: "Contracts", icon: "file", href: b + "/contracts" },
      invoices,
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
      propertyMap, water, invoices,
      documents, it(b, "Reports", "bar", "/reports"), people,
      contacts] }]; }
    case "hoa_admin": { const b = "/web/hoa"; return [{ items: [dash, schedule, hubCounted,
      propertyMap, water,
      invoices, documents, it(b, "Reports", "bar", "/reports"),
      people, contacts] }]; }
    case "hoa_member": { const b = "/web/hoa"; return [{ items: [dash, schedule, hub,
      propertyMap, water, invoices,
      documents, it(b, "Reports", "bar", "/reports"), contacts] }]; }
    case "contractor_manager": { return [{ items: [dash, schedule, hubCounted,
      propertyMap, water, invoices] }]; }
    case "contractor": { return [{ items: [dash, { ...hubCounted, label: "My work" },
      propertyMap] }]; }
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
      { label: "Community", hint: "Set up a new property", href: "/communities?add=1", app: true, icon: "building" },
    ];
    case "contractor_manager":
    case "property_manager":
    case "hoa_admin": return work;
    default: return [];
  }
}
