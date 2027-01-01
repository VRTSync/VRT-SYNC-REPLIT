import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useSearch } from "wouter";
import { roleLabel } from "@workspace/roles";
import { api, errorMessage } from "../api";
import { useCommunity } from "../community";
import { useMe } from "../session";
import { storageGet, storageSet } from "../storage";
import { date } from "../invoices/model";
import type { Inventory } from "../map/data";
import { counted, everything } from "../reports/inventory";
import { PARTS, periods, span, useReport, type Part } from "../reports/model";
import { OnTheProperty } from "../reports/OnTheProperty";
import { inventoryPages, reportPages } from "../reports/paper";
import { PrintReport } from "../reports/PrintReport";
import { Summary } from "../reports/Summary";
import { useWater } from "../water/useWater";
import { Icon } from "../shell/icons";
import { PageBand } from "../ui/PageBand";
import { PropertyPicker } from "../ui/PropertyPicker";
import { Section } from "../ui/Section";
import { SectionTabs } from "../ui/SectionTabs";
import "../styles/invoices.css";
import "../styles/water.css";
import "../styles/reports.css";

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Denver" }).format(new Date());
type Tab = "report" | "property";

export default function ReportsPage() {
  const me = useMe().data?.user;
  const { ready, activeId, active, communities, error, retry, setActive } = useCommunity();
  const params = new URLSearchParams(useSearch());
  const wanted = params.get("community");
  const [, navigate] = useLocation();
  useEffect(() => {
    if (!ready || !wanted) return;
    if (communities.some((c) => c.id === wanted)) setActive(wanted);
    navigate("/reports", { replace: true });
  }, [ready, wanted]);
  if (!me) return null;
  if (me.role === "contractor" || me.role === "contractor_manager")
    return (
      <Section title="Reports" icon="lock" tone="navy">
        <p className="usr-muted-p">Reports are not part of your account.</p>
      </Section>
    );
  if (!ready || wanted)
    return error ? (
      <Section title="Reports" icon="alert" tone="red">
        <p className="usr-muted-p">{errorMessage(error, "Your properties could not load.")}</p>
        <button type="button" className="btn btn-primary btn-sm usr-mt-sm" onClick={retry}>Try again</button>
      </Section>
    ) : null;
  if (!activeId || !active) return <PropertyPicker pageTitle="Reports" icon="bar" />;
  return <Reports key={activeId} id={activeId} name={active.name} user={{ id: me.id, by: [me.displayName, me.companyName ?? roleLabel(me.role)].filter(Boolean).join(", ") }} />;
}

function Reports({ id, name, user }: { id: string; name: string; user: { id: string; by: string } }) {
  const [tab, setTab] = useState<Tab>("report");
  const [printing, setPrinting] = useState(false);
  const day = today(),
    choices = useMemo(() => periods(day), [day]);
  const all = [...choices.recent, ...choices.months];
  const [key, setKey] = useState("90");
  const period = all.find((p) => p.key === key) ?? all[0];
  const saved = "reports.hidden." + user.id;
  const [hidden, hide] = useState<string[]>(() => (storageGet(saved) ?? "").split(",").filter(Boolean));
  const show = useMemo(() => new Set<Part>(PARTS.map((p) => p.key).filter((k) => !hidden.includes(k))), [hidden]);
  const flip = (k: Part) => {
    const next = hidden.includes(k) ? hidden.filter((x) => x !== k) : [...hidden, k];
    hide(next);
    storageSet(saved, next.join(","));
  };
  const q = useReport(id, period.from, period.to);
  const water = useWater(id);
  const items = useQuery({
    queryKey: ["report-items", id],
    queryFn: ({ signal }) => api<Inventory>(`/api/communities/${encodeURIComponent(id)}/map-items`, { signal }),
    enabled: tab === "property",
  });
  const c = useMemo(() => (items.data ? counted(items.data) : undefined), [items.data]);
  const now = tab === "report" ? q : items;
  const title = tab === "report" ? "Board packet" : "On the property";
  const dates = span(period.from, period.to);
  const about = { property: name, title, sub: tab === "report" ? dates : "Everything mapped in VRTSync", by: user.by, date: date(day, { month: "short", day: "numeric", year: "numeric" }) };
  const pages = printing ? (tab === "report" ? q.data && reportPages(q.data, show, about, water.data) : c && inventoryPages(c, about)) : undefined;
  const words = period.key.length === 7 ? "in " + date(period.from, { month: "long" }) : period.key === "year" ? "this year" : `in the ${period.label.toLowerCase()}`;
  function spreadsheet() {
    if (!c) return;
    const a = document.createElement("a"),
      url = URL.createObjectURL(new Blob([everything(c.data)], { type: "text/csv;charset=utf-8" }));
    a.href = url;
    a.download = `${name} mapped items.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  return (
    <div className="usr-page vrt-hub inv-page rp-page" data-testid="page-reports">
      <PageBand icon="bar" kicker={name} title="Reports" sub={tab === "report" ? <span data-testid="report-dates">{dates}</span> : "Everything VRTSync has mapped, counted and measured"}
        actions={
          <>
            {tab === "report" && (
              <select className="usr-select rp-when" value={key} onChange={(e) => setKey(e.target.value)} aria-label="Dates" data-testid="report-period">
                {choices.recent.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
                <optgroup label="One month">{choices.months.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}</optgroup>
              </select>
            )}
            {tab === "property" && !!c?.groups.length && <button type="button" className="btn btn-secondary" onClick={spreadsheet} data-testid="report-csv"><Icon name="download" size={16} />Spreadsheet</button>}
            <button type="button" className="btn btn-primary" disabled={!now.data || (tab === "property" && !c?.groups.length)} onClick={() => setPrinting(true)} data-testid="report-open-print"><Icon name="file" size={16} />{tab === "report" ? "Board packet" : "Print or PDF"}</button>
          </>
        } />
      <SectionTabs label="Reports" testId="report-tabs" active={tab} select={setTab} tabs={[{ id: "report", label: "Summary" }, { id: "property", label: "On the property" }]} />
      {now.isError ? (
        <Section title={title} icon="alert" tone="red">
          <p className="usr-muted-p">{errorMessage(now.error, "The report could not load.")}</p>
          <button type="button" className="btn btn-primary btn-sm usr-mt-sm" onClick={() => void now.refetch()} data-testid="report-retry">Try again</button>
        </Section>
      ) : now.isPending ? (
        <Section title={title} icon="bar" tone="teal" flush>
          <div className="usr-skeleton-list" aria-busy="true" aria-label="Loading the report">
            {[1, 2, 3, 4, 5].map((n) => (
              <div key={n} className="usr-skeleton-row"><div className="usr-skel-circle" /><div className="usr-skel-lines"><div className="usr-skel-bar usr-skel-bar--w40" /><div className="usr-skel-bar usr-skel-bar--w25" /></div></div>
            ))}
          </div>
        </Section>
      ) : tab === "report" ? (
        <Summary r={q.data!} water={water} period={words} packet={() => setPrinting(true)} />
      ) : (
        <OnTheProperty c={c!} id={id} />
      )}
      {pages && <PrintReport pages={pages} title={title} file={`${name} ${title.toLowerCase()}${tab === "report" ? " " + period.to : ""}.pdf`} close={() => setPrinting(false)}
        choose={tab === "report" && (
          <div className="rp-parts" role="group" aria-label="What to include">
            <span>Include</span>
            {PARTS.map((p) => (
              <button key={p.key} type="button" aria-pressed={show.has(p.key)} onClick={() => flip(p.key)} data-testid={"part-" + p.key}>
                <Icon name={show.has(p.key) ? "check" : "plus"} size={14} />{p.label}
              </button>
            ))}
          </div>
        )} />}
    </div>
  );
}
