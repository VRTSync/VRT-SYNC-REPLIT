import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { date, type Invoice } from "../invoices/model";

/** One work order, as the report shows it. */
export interface WorkLine {
  id: string;
  number: number;
  title: string;
  category: string;
  type: "service_request" | "extra_work";
  contractor: string | null;
  place: string | null;
  priceCents: number | null;
  /** The day it was finished, for finished work. */
  finishedOn: string | null;
  /** "Waiting on the HOA Admin, 2 days", for open work. */
  waiting: string | null;
  status: string;
  /** A price is waiting for a yes or no. */
  decision: boolean;
  safety: boolean;
  /** Done by someone outside VRTSync. */
  outside: string | null;
}
/** One contract service. `day` is when it was done, is due or was due. */
export interface ServiceLine {
  id: string;
  name: string;
  category: string;
  contractor: string | null;
  day: string;
  state: "done" | "late" | "next";
}
export interface PropertyReport {
  today: string;
  community: string;
  finished: WorkLine[];
  services: ServiceLine[];
  /** Everything open today, whatever dates were chosen. */
  open: WorkLine[];
  invoices: Invoice[];
}
export const PARTS = [
  { key: "decisions", label: "Needs a decision" },
  { key: "water", label: "Water" },
  { key: "finished", label: "Work finished" },
  { key: "services", label: "Contract services" },
  { key: "open", label: "Still open" },
  { key: "invoices", label: "Invoices" },
] as const;
export type Part = (typeof PARTS)[number]["key"];

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
/** The choices of dates: the last 30 days, the last 12 months one by one, 3 months and the year. */
export function periods(today: string) {
  const [y, m, d] = today.split("-").map(Number);
  const months = Array.from({ length: 12 }, (_, i) => {
    const from = iso(y, m - 1 - i, 1),
      end = iso(y, m - i, 0);
    return { key: from.slice(0, 7), label: date(from, { month: "long", year: "numeric" }) + (i ? "" : ", so far"), from, to: i ? end : today };
  });
  return {
    recent: [
      { key: "30", label: "Last 30 days", from: iso(y, m - 1, d - 29), to: today },
      { key: "90", label: "Last 3 months", from: iso(y, m - 4, Math.min(d, Number(iso(y, m - 3, 0).slice(8))) + 1), to: today },
      { key: "year", label: `${y}, so far`, from: `${y}-01-01`, to: today },
    ],
    months,
  };
}
export const span = (from: string, to: string) => {
  const o = { month: "short", day: "numeric" } as const,
    year = { ...o, year: "numeric" } as const;
  return `${date(from, from.slice(0, 4) === to.slice(0, 4) ? o : year)} to ${date(to, year)}`;
};
export const dollars = (cents: number) =>
  (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents % 100 ? 2 : 0 });
export const many = (n: number, one: string, more = one + "s") => `${n} ${n === 1 ? one : more}`;

export const useReport = (id: string | null, from: string, to: string) =>
  useQuery({
    queryKey: ["report", id, from, to],
    queryFn: ({ signal }) => api<PropertyReport>(`/api/app/reports/property?${new URLSearchParams({ communityId: id!, from, to })}`, { signal }),
    enabled: !!id,
  });

/** The words under a work order, the same on screen and on paper. */
export const under = (w: WorkLine) =>
  [w.outside ? `Done outside VRTSync${w.outside === "yes" ? "" : " by " + w.outside}` : w.waiting?.includes(w.contractor ?? "?") ? "" : w.contractor, w.place, w.waiting].filter(Boolean).join(" · ");
