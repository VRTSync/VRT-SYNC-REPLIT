export const required = ['details', 'map', 'contractor', 'contract', 'people'] as const;
const layers = { community: 'Landscape', irrigation: 'Irrigation', trees: 'Trees', snow: 'Snow' };
export type Person = {
  id: string; role: string; isActive: boolean; hoa: boolean; member: boolean;
  contractor: boolean; addedAt: Date; lastActiveAt: Date | null;
};
export type Agreement = {
  id: string; title: string; startDate: string; endDate: string; active: boolean;
  contractor: boolean; services: number; hasPdf: boolean;
};
export type Facts = {
  name: string; address: string | null; city: string | null;
  managementCompanyId: string | null; selfManaged: boolean; layersNotNeeded: string[];
  mapped: Record<string, number>; missingDetails: number; people: Person[];
  contracts: Agreement[]; files: number; changes: (Date | null)[];
};
export function customerContact(p: Person) {
  return p.isActive && ((p.hoa && p.role === 'hoa_admin') || (p.member && p.role === 'property_manager'));
}
function state(done: boolean, started = false) {
  return done ? 'done' : started ? 'started' : 'none';
}
export function onboarding(f: Facts, now: Date) {
  const details = [f.name.trim(), f.address?.trim(), f.city?.trim(), f.managementCompanyId || f.selfManaged];
  const coverage = Object.entries(layers).map(([key, name]) => ({
    key, name, items: f.mapped[key] ?? 0, notNeeded: f.layersNotNeeded.includes(key),
  }));
  const uncovered = coverage.filter(l => !l.items && !l.notNeeded);
  const mapped = coverage.some(l => l.items > 0);
  const staff = f.people.filter(p => p.member && p.isActive && p.contractor);
  const manager = staff.some(p => p.role === 'contractor_manager');
  const active = f.contracts.filter(c => c.active);
  const company = !!staff.length || active.some(c => c.contractor);
  const dated = active.filter(c => c.startDate && c.endDate && c.endDate >= c.startDate && c.contractor);
  const contacts = f.people.filter(customerContact);
  const admin = contacts.some(p => p.role === 'hoa_admin');
  const pm = contacts.some(p => p.role === 'property_manager');
  const used = contacts.some(p => p.lastActiveAt && p.lastActiveAt >= p.addedAt);
  const steps = {
    details: { state: state(details.every(Boolean), details.some(Boolean)), name: f.name, address: f.address,
      city: f.city, managementCompanyId: f.managementCompanyId, selfManaged: f.selfManaged },
    map: { state: state(mapped && !uncovered.length, mapped || coverage.some(l => l.notNeeded)),
      layers: coverage, missingDetails: f.missingDetails },
    contractor: { state: state(manager, company), company, accountManager: manager },
    contract: { state: state(dated.some(c => c.services > 0), active.length > 0), contracts: active },
    people: { state: state(admin && (pm || f.selfManaged), admin || pm), hoaAdmin: admin, propertyManager: pm, selfManaged: f.selfManaged },
    documents: { state: state(f.files > 0), files: f.files },
    first_sign_in: { state: state(used, !!contacts.length), active: used },
  };
  const missing = required.filter(k => steps[k].state !== 'done');
  const next = missing[0] ?? 'live';
  const lastChangeAt = new Date(Math.max(...f.changes.map(d => d?.getTime() ?? 0)));
  const days = Math.floor((+now - +lastChangeAt) / 86400000);
  const stalled = days >= 10;
  const reasons = {
    details: 'Address or management company is missing.',
    map: mapped ? `${uncovered.map(l => l.name).join(', ')} still to map.` : 'Nothing is mapped yet.',
    contractor: company ? 'No Account Manager yet.' : 'No contractor yet.',
    contract: dated.length ? 'The contract has no services.' : 'No contract yet.',
    people: admin ? 'No Property Manager yet.' : 'No HOA Admin yet.',
    live: 'Ready to go live.',
  };
  const why = reasons[next] + (stalled ? ` Nothing has changed in ${days} days.` : '');
  return { steps, missing, stepsDone: required.length - missing.length, next, why, stalled, lastChangeAt };
}
