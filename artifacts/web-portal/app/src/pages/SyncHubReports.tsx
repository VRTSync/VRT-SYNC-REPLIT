import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useSearch } from "wouter";
import { api } from "../api";
import { useCommunity } from "../community";
import { isStaff, useMe } from "../session";
import { HubMark } from "../ui/HubMark";
import { PageBand } from "../ui/PageBand";
import { Section } from "../ui/Section";
import { shift, today } from "../synchub/actions/validate";
import { ReportTable, type Report } from "../synchub/reports/ReportTable";
import { isCalendarDate } from "../contractEditor/state";
const reasons = {
  no_contractor: "No contractor here does this work",
  urgent: "Urgent, couldn't wait",
  board_picked: "The board picked a vendor",
  cheaper: "Cheaper or better quote elsewhere",
  other: "Something else",
};
const states = {
  pending: "Waiting to confirm",
  confirmed: "Confirmed",
  disputed: "Disputed",
  taken_back: "Taken back",
};
export default function SyncHubReports() {
  const me = useMe().data;
  if (!me) return null;
  if (!isStaff(me.user.role))
    return (
      <div className="usr-page" data-testid="reports-forbidden">
        <Section title="SyncHub reports" icon="hub" tone="navy">
          <p className="usr-muted-p">This page is for VRTSync staff.</p>
          <div className="usr-mt-sm">
            <Link href="/" className="btn btn-primary btn-sm" data-testid="reports-back">
              Back to Dashboard
            </Link>
          </div>
        </Section>
      </div>
    );
  return <Reports />;
}
function useReport(url: string, enabled: boolean) {
  return useQuery({
    queryKey: ["synchub", "reports", url],
    queryFn: ({ signal }) => api<Report>(url, { signal }),
    enabled,
    retry: false,
  });
}
function Reports() {
  const { communities } = useCommunity();
  const [path, navigate] = useLocation(),
    p = new URLSearchParams(useSearch());
  function update(values: Record<string, string>) {
    const next = new URLSearchParams(p);
    for (const [key, value] of Object.entries(values)) value ? next.set(key, value) : next.delete(key);
    navigate(path + "?" + next);
  }
  const outside = p.get("tab") !== "overrides",
    range = p.get("range") || "90",
    custom = range === "custom",
    end = today();
  const from = custom
      ? p.get("from") || ""
      : range === "year"
        ? end.slice(0, 4) + "-01-01"
        : shift(end, range === "30" ? -29 : -89),
    to = custom ? p.get("to") || "" : end;
  const error =
    !isCalendarDate(from) || !isCalendarDate(to)
      ? "Choose both dates."
      : from > to
        ? "The start date is after the end date."
        : "";
  const property = p.get("communityId") || "",
    reason = p.get("reason") || "",
    state = p.get("state") || "";
  const url = (name: string, values: Record<string, string>) =>
    "/api/synchub/reports/" +
    name +
    "?" +
    new URLSearchParams({ from, to, ...Object.fromEntries(Object.entries(values).filter(([, v]) => v)) });
  const outUrl = url("handled-outside", { communityId: property, reason }),
    overUrl = url("overrides", { state });
  const out = useReport(outUrl, !error && outside),
    over = useReport(overUrl, !error),
    q = outside ? out : over;
  const disputed = over.data?.countsByState?.disputed || 0;
  const counts = (outside ? out.data?.countsByReason : over.data?.countsByState) || {},
    total = Object.values(counts).reduce((a, b) => a + b, 0);
  const rows = q.data?.rows || [];
  return (
    <div className="vrt-page vrt-synchub hf-reports" data-testid="page-synchub-reports">
      <PageBand
        iconNode={<HubMark />}
        kicker="VRTSync staff"
        title="SyncHub reports"
        sub="Where work leaves VRTSync, and every approval staff recorded for someone else."
      />
      <div className="usr-tabs">
        {["Handled outside", "Staff overrides"].map((label, i) => (
          <button
            key={label}
            data-testid={i ? "tab-overrides" : "tab-outside"}
            className={"usr-tab" + (outside === !i ? " is-active" : "")}
            aria-pressed={outside === !i}
            onClick={() => update({ tab: i ? "overrides" : "handled-outside" })}
          >
            <span>{label}</span>
            {i === 1 && disputed > 0 && <span className="usr-tab-pill hot">{disputed} disputed</span>}
          </button>
        ))}
      </div>
      <div className="hf-filters">
        <select
          aria-label="Date range"
          data-testid="report-range"
          value={range}
          onChange={(e) =>
            update({
              range: e.target.value,
              ...(e.target.value === "custom" ? { from, to } : { from: "", to: "" }),
            })
          }
        >
          <option value="90">Last 90 days</option>
          <option value="30">Last 30 days</option>
          <option value="year">This year</option>
          <option value="custom">Choose dates…</option>
        </select>
        {custom && (
          <>
            <input
              aria-label="Start date"
              type="date"
              data-testid="report-from"
              value={from}
              onChange={(e) => update({ from: e.target.value })}
            />
            <input
              aria-label="End date"
              type="date"
              data-testid="report-to"
              value={to}
              onChange={(e) => update({ to: e.target.value })}
            />
          </>
        )}
        {outside && (
          <select
            data-testid="report-property"
            aria-label="Property"
            value={property}
            onChange={(e) => update({ communityId: e.target.value })}
          >
            <option value="">All properties</option>
            {communities.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        )}
        <button
          className="btn btn-secondary"
          disabled={!!error || q.isError || !rows.length}
          data-testid="report-csv"
          onClick={() => {
            window.location.assign((outside ? outUrl : overUrl) + "&format=csv");
          }}
        >
          Download CSV
        </button>
      </div>
      {error ? (
        <p role="alert" className="hf-note red">
          {error}
        </p>
      ) : q.isError ? (
        <div role="alert" className="vrt-state-card">
          Couldn't load the report{" "}
          <button className="btn btn-secondary" data-testid="report-retry" onClick={() => void q.refetch()}>
            Try again
          </button>
        </div>
      ) : q.isPending ? (
        <div role="status" aria-label="Loading report">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="vrt-skel" style={{ height: 46, marginBottom: 8 }} />
          ))}
        </div>
      ) : (
        <>
          {(total > 0 || !!(outside ? reason : state)) && (
            <div className="hf-chips">
              {Object.entries({ "": "All", ...(outside ? reasons : states) }).map(([key, label]) => {
                const active = key === (outside ? reason : state);
                return (
                  <button
                    key={key}
                    className={"usr-chip" + (active ? " is-active" : "")}
                    data-testid={"report-chip-" + (key || "all")}
                    aria-pressed={active}
                    onClick={() => update({ [outside ? "reason" : "state"]: key })}
                  >
                    {label} <span>{key ? counts[key] || 0 : total}</span>
                  </button>
                );
              })}
            </div>
          )}
          {rows.length ? (
            <ReportTable rows={rows} outside={outside} />
          ) : (
            <div className="vrt-state-card" data-testid="report-empty">
              <b>{outside ? "Nothing was handled outside VRTSync" : "No staff overrides"}</b>{" "}
              {custom ? `from ${from} to ${to}` : range === "year" ? "this year" : `in the last ${range} days`}.
            </div>
          )}
        </>
      )}
    </div>
  );
}
