import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { type Draft, isCalendarDate } from "./state";
type Shared = { category: string; otherCompany: string };
export type ScheduleExtras = { extraContractorReason?: string | null; sharedCategories?: Shared[] };
const title = (s: string) => s[0].toUpperCase() + s.slice(1);
export function useOverlap(id: string, draft: Draft | null | undefined, saved?: ScheduleExtras) {
  const c = draft?.contract;
  const categories = [...new Set(draft?.services.map((s) => s.category))].sort().join(",");
  const query =
    c?.companyId && isCalendarDate(c.startDate) && isCalendarDate(c.endDate) && c.startDate < c.endDate
      ? new URLSearchParams({
          companyId: c.companyId,
          startDate: c.startDate,
          endDate: c.endDate,
          categories,
        }).toString()
      : "";
  const [result, set] = useState<{ query: string; rows: Shared[] }>();
  useEffect(() => {
    if (!query) {
      set(undefined);
      return;
    }
    const abort = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const rows = await api<Shared[]>(`/api/contracts/${encodeURIComponent(id)}/shared-categories?${query}`, {
          signal: abort.signal,
        });
        if (!abort.signal.aborted) set({ query, rows });
      } catch {
        if (!abort.signal.aborted) set({ query, rows: [] });
      } // Save still checks overlaps on the server.
    }, 300);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [query, id]);
  const rows = query ? (result?.rows ?? saved?.sharedCategories ?? []) : [];
  return {
    rows,
    categories: useMemo(() => [...new Set(rows.map((r) => title(r.category)))], [rows]),
    checking: !!query && query !== result?.query,
  };
}
export function OverlapReason({
  rows,
  categories,
  value,
  change,
}: {
  rows: Shared[];
  categories: string[];
  value: string;
  change: (v: string) => void;
}) {
  const companies = [...new Set(rows.map((r) => r.otherCompany))];
  return (
    <div className="hf-note amber hf-overlap" data-testid="shared-categories">
      <label>
        {companies.map((company) => (
          <b key={company}>
            {company} already holds{" "}
            {rows
              .filter((r) => r.otherCompany === company)
              .map((r) => title(r.category))
              .join(", ")}{" "}
            here.{" "}
          </b>
        ))}
        Normally one contractor holds each category. Why is a second one needed?
        <textarea
          data-testid="extra-contractor-reason"
          maxLength={500}
          required
          value={value}
          onChange={(e) => change(e.target.value)}
        />
      </label>
      <small>
        Shown to whoever routes {categories.join(", ")} work here, so they know which contractor to pick.
      </small>
    </div>
  );
}
