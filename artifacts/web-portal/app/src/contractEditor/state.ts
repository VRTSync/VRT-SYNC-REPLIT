/* SC2b contract editor: draft model, reducer and pure validation (mirrors the server rules). */
import type { Completion, ScheduleContract } from "../schedule/api";
import { addDays, fmt } from "../schedule/model";

export type Kind = "counted" | "repeating" | "as_needed" | "on_request";
export const KINDS: { id: Kind; label: string; hint: string }[] = [
  { id: "counted", label: "Counted visits", hint: "Each visit is marked done" },
  { id: "repeating", label: "Repeating", hint: "In season, not logged" },
  { id: "as_needed", label: "As needed", hint: "In season, not logged" },
  { id: "on_request", label: "On request", hint: "Priced when ordered" },
];
export const KIND_LABEL: Record<string, string> = Object.fromEntries(KINDS.map((k) => [k.id, k.label]));
export const MAX_WINDOWS = 12;
export const EARLY_DAYS = 92;

export interface DraftWindow { key: string; id?: string; startDate: string; endDate: string; completion: Completion | null }
export interface DraftService {
  key: string; id?: string; name: string; description: string; category: string; kind: Kind;
  includedText: string; cadenceText: string; covers: string[]; photoRequired: boolean; windows: DraftWindow[];
}
export interface DraftRate { key: string; label: string; amount: string; unit: string; note: string }
export interface DraftContract { extraContractorReason: string; title: string; startDate: string; endDate: string; companyId: string; pdfObjectKey: string | null }
export interface Draft { contract: DraftContract; services: DraftService[]; rates: DraftRate[]; copied?: boolean }
export interface Problem { serviceKey?: string; text: string }

let seq = 0;
export const newKey = () => "k" + (++seq) + "-" + Math.random().toString(36).slice(2, 7);

export const isLocked = (w: DraftWindow) => !!w.completion;
export const lockedCount = (s: DraftService) => s.windows.filter(isLocked).length;

const toKind = (k: string): Kind => (KINDS.some((x) => x.id === k) ? (k as Kind) : "counted");

export function centsToAmount(c: number) { return (c / 100).toFixed(2); }

export function fromSchedule(contract: DraftContract, sc: ScheduleContract | null): Draft {
  return {
    contract,
    services: (sc?.services ?? []).map((s) => ({
      key: newKey(), id: s.id, name: s.name, description: s.description ?? "", category: String(s.category),
      kind: toKind(String(s.kind)), includedText: s.includedText ?? "", cadenceText: s.cadenceText ?? "",
      photoRequired: s.photoRequired ?? false,
      covers: [...(s.covers ?? [])],
      windows: s.windows.map((w) => ({ key: newKey(), id: w.id, startDate: w.startDate, endDate: w.endDate, completion: w.completion ?? null })),
    })),
    rates: (sc?.rates ?? []).map((r) => ({ key: newKey(), label: r.label, amount: centsToAmount(r.amountCents), unit: r.unit ?? "", note: r.note ?? "" })),
  };
}

/** Add whole years; Feb 29 becomes Feb 28. */
export function shiftYears(d: string, years: number): string {
  if (!d) return d;
  const [y, m, day] = d.split("-");
  const target = Number(y) + years;
  const leap = target % 4 === 0 && (target % 100 !== 0 || target % 400 === 0);
  const md = m === "02" && day === "29" && !leap ? "02-28" : m + "-" + day;
  return String(target).padStart(4, "0") + "-" + md;
}

export function copyYears(sourceStart: string, targetStart: string): number {
  const diff = Number(targetStart.slice(0, 4)) - Number(sourceStart.slice(0, 4));
  return sourceStart < targetStart ? Math.max(1, diff) : diff;
}

/** Copy services (no ids, no completions, windows shifted) and rates from another contract. */
export function copyFrom(src: ScheduleContract, targetStart: string) {
  const years = targetStart ? copyYears(src.startDate, targetStart) : 0;
  const copied = fromSchedule({ extraContractorReason: "", title: "", startDate: "", endDate: "", companyId: "", pdfObjectKey: null }, src);
  const services = copied.services.map((s) => ({
    ...s, id: undefined,
    windows: s.windows.map((w) => ({ key: newKey(), startDate: shiftYears(w.startDate, years), endDate: shiftYears(w.endDate, years), completion: null })),
  }));
  return { services, rates: copied.rates, years };
}

export function emptyService(): DraftService {
  return { key: newKey(), name: "", description: "", category: "landscape", kind: "counted", includedText: "", cadenceText: "", covers: [], photoRequired: false, windows: [{ key: newKey(), startDate: "", endDate: "", completion: null }] };
}

/* ---------- reducer ---------- */
export type Action =
  | { type: "reset"; draft: Draft }
  | { type: "contract"; patch: Partial<DraftContract> }
  | { type: "service"; key: string; patch: Partial<Pick<DraftService, "name" | "description" | "category" | "includedText" | "cadenceText" | "photoRequired" | "covers">> }
  | { type: "kind"; key: string; kind: Kind }
  | { type: "addService"; service: DraftService }
  | { type: "removeService"; key: string }
  | { type: "restoreService"; service: DraftService; index: number }
  | { type: "move"; key: string; dir: -1 | 1 }
  | { type: "addWindow"; key: string }
  | { type: "window"; key: string; wkey: string; patch: Partial<Pick<DraftWindow, "startDate" | "endDate">> }
  | { type: "removeWindow"; key: string; wkey: string }
  | { type: "addRate" }
  | { type: "rate"; key: string; patch: Partial<Omit<DraftRate, "key">> }
  | { type: "removeRate"; key: string }
  | { type: "copy"; services: DraftService[]; rates: DraftRate[] };

function mapService(d: Draft, key: string, fn: (s: DraftService) => DraftService): Draft {
  return { ...d, services: d.services.map((s) => (s.key === key ? fn(s) : s)) };
}

export function reducer(d: Draft | null, a: Action): Draft | null {
  if (a.type === "reset") return a.draft;
  if (!d) return d;
  switch (a.type) {
    case "contract": return { ...d, contract: { ...d.contract, ...a.patch } };
    case "service": return mapService(d, a.key, (s) => ({ ...s, ...a.patch }));
    case "kind": return mapService(d, a.key, (s) => {
      if (s.kind === a.kind) return s;
      if (lockedCount(s) && a.kind !== "counted") return s;
      const windows = a.kind === "on_request" ? [] : a.kind === "counted" ? s.windows : s.windows.slice(0, 1);
      return { ...s, kind: a.kind, windows };
    });
    case "addService": return { ...d, services: [...d.services, a.service] };
    case "removeService": return { ...d, services: d.services.filter((s) => s.key !== a.key || lockedCount(s) > 0) };
    case "restoreService": {
      const services = [...d.services];
      services.splice(Math.min(a.index, services.length), 0, a.service);
      return { ...d, services };
    }
    case "move": {
      const i = d.services.findIndex((s) => s.key === a.key);
      const j = i + a.dir;
      if (i < 0 || j < 0 || j >= d.services.length) return d;
      const services = [...d.services];
      [services[i], services[j]] = [services[j], services[i]];
      return { ...d, services };
    }
    case "addWindow": return mapService(d, a.key, (s) => {
      const max = s.kind === "counted" ? MAX_WINDOWS : s.kind === "on_request" ? 0 : 1;
      if (s.windows.length >= max) return s;
      return { ...s, windows: [...s.windows, { key: newKey(), startDate: "", endDate: "", completion: null }] };
    });
    case "window": return mapService(d, a.key, (s) => ({ ...s, windows: s.windows.map((w) => (w.key === a.wkey && !isLocked(w) ? { ...w, ...a.patch } : w)) }));
    case "removeWindow": return mapService(d, a.key, (s) => ({ ...s, windows: s.windows.filter((w) => w.key !== a.wkey || isLocked(w)) }));
    case "addRate": return { ...d, rates: [...d.rates, { key: newKey(), label: "", amount: "", unit: "", note: "" }] };
    case "rate": return { ...d, rates: d.rates.map((r) => (r.key === a.key ? { ...r, ...a.patch } : r)) };
    case "removeRate": return { ...d, rates: d.rates.filter((r) => r.key !== a.key) };
    case "copy": return { ...d, services: a.services, rates: a.rates, copied: true };
  }
  return d;
}

/* ---------- validation ---------- */
export const earliestStart = (contractStart: string) => addDays(contractStart, -EARLY_DAYS);
export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < "0001-01-01") return false;
  const d = new Date(value + "T00:00:00Z");
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function windowError(c: DraftContract, w: DraftWindow): string {
  if (isLocked(w)) {
    if (!isCalendarDate(c.startDate) || !isCalendarDate(c.endDate)) return "";
    const outside = w.endDate < c.startDate || w.endDate > c.endDate || w.startDate < earliestStart(c.startDate);
    return outside ? "Marked done and outside the new contract dates. Undo it on the Schedule or keep the dates." : "";
  }
  if (!w.startDate || !w.endDate) return "Enter both dates.";
  if (!isCalendarDate(w.startDate) || !isCalendarDate(w.endDate)) return "Enter valid calendar dates.";
  if (w.endDate < w.startDate) return "The window ends before it starts.";
  if (!isCalendarDate(c.startDate) || !isCalendarDate(c.endDate)) return "";
  if (w.endDate < c.startDate || w.endDate > c.endDate) return `Must end between ${fmt(c.startDate, true)} and ${fmt(c.endDate, true)} (the contract year).`;
  if (w.startDate < earliestStart(c.startDate)) return `Starts more than ${EARLY_DAYS} days before the contract starts (${fmt(c.startDate, true)}). Earliest start: ${fmt(earliestStart(c.startDate), true)}.`;
  return "";
}

const rateHasValue = (r: DraftRate) => !!(r.label.trim() || r.amount.trim() || r.unit.trim() || r.note.trim());

export function rateError(r: DraftRate): string {
  if (!rateHasValue(r)) return "";
  if (!r.label.trim()) return "Item is required.";
  const v = r.amount.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(v) && !/^\.\d{1,2}$/.test(v)) return "Amount must be a number of 0 or more, with at most 2 decimals.";
  return "";
}

export function validate(d: Draft, shared: string[] = []): Problem[] {
  const p: Problem[] = [];
  const c = d.contract;
  if (shared.length && (c.extraContractorReason || "").trim().length < 10)
    p.push({ text: `Say why a second ${shared.join(", ")} contractor is needed.` });
  if (!c.title.trim()) p.push({ text: "Contract needs a title." });
  if (!c.startDate || !c.endDate) p.push({ text: "Contract needs start and end dates." });
  else if (!isCalendarDate(c.startDate) || !isCalendarDate(c.endDate)) p.push({ text: "Enter valid contract dates." });
  else if (c.endDate <= c.startDate) p.push({ text: "Contract end date must be after its start date." });
  if (!c.companyId) p.push({ text: "Choose a contractor company." });
  d.services.forEach((s) => {
    const name = s.name.trim() || "New service";
    if (!s.name.trim()) p.push({ serviceKey: s.key, text: "A service has no name." });
    if (s.kind === "counted" && s.windows.length < 1) p.push({ serviceKey: s.key, text: `${name}: counted visits need at least one window.` });
    if (s.kind === "counted" && s.windows.length > MAX_WINDOWS) p.push({ serviceKey: s.key, text: `${name}: at most ${MAX_WINDOWS} windows.` });
    if (s.kind === "on_request") return;
    s.windows.forEach((w, i) => {
      const e = windowError(c, w);
      if (e) p.push({ serviceKey: s.key, text: `${name}, ${s.kind === "counted" ? "window " + (i + 1) : "season"}: ${e}` });
    });
  });
  d.rates.forEach((r, i) => {
    const e = rateError(r);
    if (e) p.push({ text: `Rate ${i + 1}${r.label.trim() ? " (" + r.label.trim() + ")" : ""}: ${e}` });
  });
  return p;
}

export function stats(d: Draft) {
  return {
    services: d.services.length,
    counted: d.services.filter((s) => s.kind === "counted").reduce((a, s) => a + s.windows.length, 0),
    done: d.services.reduce((a, s) => a + lockedCount(s), 0),
    onRequest: d.services.filter((s) => s.kind === "on_request").length,
  };
}

/* ---------- payload ---------- */
const orNull = (s: string) => (s.trim() ? s.trim() : null);

export function toPayload(d: Draft) {
  return {
    contract: {
      title: d.contract.title.trim(),
      startDate: d.contract.startDate,
      endDate: d.contract.endDate,
      contractorCompanyId: d.contract.companyId,
      extraContractorReason: orNull(d.contract.extraContractorReason || ""),
      pdfObjectKey: d.contract.pdfObjectKey || null,
    },
    services: d.services.map((s, i) => ({
      ...(s.id ? { id: s.id } : {}),
      name: s.name.trim(),
      description: orNull(s.description),
      category: s.category,
      kind: s.kind,
      includedText: orNull(s.includedText),
      cadenceText: orNull(s.cadenceText),
      photoRequired: s.kind === "counted" ? s.photoRequired : false,
      covers: [...s.covers].sort(),
      sortOrder: i,
      windows: s.kind === "on_request" ? [] : s.windows.map((w) => ({ ...(w.id ? { id: w.id } : {}), startDate: w.startDate, endDate: w.endDate })),
    })),
    rates: d.rates.filter(rateHasValue).map((r, i) => ({
      label: r.label.trim(),
      amountCents: Math.round(Number(r.amount) * 100),
      unit: orNull(r.unit),
      note: orNull(r.note),
      sortOrder: i,
    })),
  };
}

export const snapshot = (d: Draft | null) => (d ? JSON.stringify({ ...toPayload(d), copied: !!d.copied }) : "");

export function windowsSummary(s: DraftService): string {
  if (s.kind === "on_request") return "No windows; priced when ordered";
  if (s.windows.length) return s.windows.map((w) => (w.startDate && w.endDate ? fmt(w.startDate) + " to " + fmt(w.endDate) : "Dates needed")).join(" · ");
  return s.kind === "counted" ? "No windows yet" : s.cadenceText.trim() || "No season dates";
}
