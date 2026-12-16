import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useSearch } from "wouter";
import { ApiError, errorMessage } from "../api";
import { useCommunity } from "../community";
import { isStaff, useMe } from "../session";
import { getSchedule, scheduleKey, type RetryStore, type ScheduleContract, type ScheduleResponse } from "../schedule/api";
import { buildQuery, catColor, catLabel, CATEGORIES, filterServices, fmt, parseQuery, type StateFilter, type View } from "../schedule/model";
import YearView from "../schedule/YearView";
import MonthView from "../schedule/MonthView";
import SheetView from "../schedule/SheetView";
import ServiceDrawer from "../schedule/ServiceDrawer";
import MarkDoneDialog from "../schedule/MarkDoneDialog";
import { ContractsCard, NewContractLauncher } from "../contractEditor/ContractsCard";
import { openContractPdf } from "../contractEditor/data";
import { PropertyPicker } from "../ui/PropertyPicker";
import { Section } from "../ui/Section";
import { StatStrip } from "../ui/StatStrip";

function useMedia(q: string) {
  const [m, setM] = useState(() => typeof window !== "undefined" && window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const on = () => setM(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [q]);
  return m;
}

interface Notice { id: number; text: string }

export default function SchedulePage() {
  const { ready, activeId, active, error: communityError, retry } = useCommunity();
  // Failed photo attachments, kept for the life of this page across drawer/contract/community switches.
  const retryStore = useRef<RetryStore>(new Map()).current;
  const me = useMe();
  const role = me.data?.user.role ?? "";
  const [notice, setNotice] = useState<Notice | null>(null);
  const notify = useCallback((text: string) => setNotice({ id: Date.now() + Math.random(), text }), []);
  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(t);
  }, [notice]);

  let body;
  const title = <div className="page-header"><h1 id="sched-title" data-testid="text-page-title">Schedule</h1></div>;
  if (me.isPending) body = <>{title}<div className="vrt-state-card" data-testid="state-loading">Loading schedule…</div></>;
  else if (role === "contractor") body = <>{title}<div className="vrt-state-card" data-testid="state-crew-schedule-unavailable">
    <p className="vrt-state-copy">The contract schedule is kept by your Account Manager.</p>
    <Link href="/" className="btn btn-primary" data-testid="link-back-dashboard">Back to dashboard</Link>
  </div></>;
  else if (!ready && communityError) body = <>{title}<div className="vrt-state-card" data-testid="state-community-error">
    <p className="vrt-state-copy">{errorMessage(communityError, "Communities could not load.")}</p>
    <button type="button" className="btn btn-primary" onClick={retry} data-testid="button-retry-communities">Retry</button>
  </div></>;
  else if (!ready) body = <>{title}<div className="vrt-state-card" data-testid="state-loading">Loading schedule…</div></>;
  else if (!activeId) body = <PropertyPicker pageTitle="Schedule" headingId="sched-title" />;
  else body = <CommunitySchedule key={activeId} communityId={activeId} communityName={active?.name ?? ""} role={role} notify={notify} retryStore={retryStore} />;

  return (
    <section className="vrt-page vrt-sched" aria-labelledby="sched-title">
      {body}
      {notice && (
        <div className="sc-toast" role="status" data-testid="toast-notice">
          <span>{notice.text}</span>
          <button type="button" className="sc-x" aria-label="Dismiss" onClick={() => setNotice(null)} data-testid="button-dismiss-notice">×</button>
        </div>
      )}
    </section>
  );
}

function CommunitySchedule({ communityId, communityName, role, notify, retryStore }: { communityId: string; communityName: string; role: string; notify: (t: string) => void; retryStore: RetryStore }) {
  const q = useQuery({ queryKey: scheduleKey(communityId), queryFn: ({ signal }) => getSchedule(communityId, signal) });
  const [contractId, setContractId] = useState<string | null>(null);
  const header = (meta?: ReactNode, actions?: ReactNode) => (
    <div className="page-header sc-header">
      <div>
        <h1 id="sched-title" data-testid="text-page-title">Schedule</h1>
        {meta && <p className="sc-meta" data-testid="text-schedule-meta">{meta}</p>}
      </div>
      {role === "hoa_member" && <span className="badge sc-badge-gray" data-testid="badge-read-only">Read-only access</span>}
      {actions}
    </div>
  );
  if (q.isPending) return <>{header()}<div className="vrt-state-card" data-testid="state-loading">Loading schedule…</div></>;
  if (q.isError) {
    const forbidden = q.error instanceof ApiError && q.error.status === 403;
    return <>{header()}<div className="vrt-state-card" data-testid="state-error">
      <p className="vrt-state-copy">{forbidden ? "You don't have access to this community's schedule." : errorMessage(q.error)}</p>
      {!forbidden && <button type="button" className="btn btn-primary" onClick={() => void q.refetch()} data-testid="button-retry">Retry</button>}
    </div></>;
  }
  const data: ScheduleResponse = q.data;
  if (!data.contracts.length) {
    return <>{header(<strong>{communityName}</strong>)}<div className="vrt-state-card" data-testid="state-no-contract">
      <p className="vrt-state-copy">There is no contract schedule for {communityName} yet.</p>
      {isStaff(role) && <NewContractLauncher communityId={communityId} communityName={communityName} />}
    </div>{role === "admin" && <ContractsCard communityId={communityId} communityName={communityName} today={data.today} />}</>;
  }
  const contract = data.contracts.find((c) => c.id === contractId) ?? data.contracts[0];
  const meta = (
    <>
      <strong>{communityName}</strong> · {contract.title} · {fmt(contract.startDate, true)} – {fmt(contract.endDate, true)}
      {contract.company && <> · <strong>{contract.company.name}</strong></>}
    </>
  );
  return (
    <>
      {header(meta, contract.canEdit ? (
        <div className="sc-header-actions vrt-cedit" data-testid="actions-staff">
          {contract.hasPdf && (
            <button type="button" className="btn btn-secondary" onClick={() => { openContractPdf(contract.id).catch((err) => notify(errorMessage(err, "The contract PDF could not open."))); }} data-testid="button-contract-pdf">Contract PDF</button>
          )}
          <Link href={`/schedule/contract/${contract.id}/edit`} className="btn btn-primary" data-testid="link-edit-schedule">Edit schedule</Link>
        </div>
      ) : undefined)}
      {data.contracts.length > 1 && (
        <div className="sc-contracts" role="group" aria-label="Contracts">
          {data.contracts.map((c) => (
            <button key={c.id} type="button" className={"sc-pill" + (c.id === contract.id ? " is-on" : "")} aria-pressed={c.id === contract.id}
              onClick={() => setContractId(c.id)} data-testid={"button-contract-" + c.id}>
              {(c.company?.name ?? "No company") + " · " + c.title}
            </button>
          ))}
        </div>
      )}
      <ContractSchedule key={contract.id} communityId={communityId} contract={contract} today={data.today} readOnly={role === "hoa_member"} notify={notify} retryStore={retryStore} />
      {role === "admin" && <ContractsCard communityId={communityId} communityName={communityName} today={data.today} />}
    </>
  );
}

function ContractSchedule({ communityId, contract, today, readOnly, notify, retryStore }: {
  communityId: string; contract: ScheduleContract; today: string; readOnly: boolean; notify: (t: string) => void; retryStore: RetryStore;
}) {
  const search = useSearch();
  const [location, navigate] = useLocation();
  const wide = useMedia("(min-width: 900px)");
  const phone = useMedia("(max-width: 599px)");
  const query = parseQuery(search);
  let view: View = query.view ?? (wide ? "year" : "sheet");
  if (phone && view === "year") view = "sheet";
  const cats = CATEGORIES.filter((c) => contract.services.some((s) => s.category === c));
  const cat = query.cat && cats.includes(query.cat as typeof cats[number]) ? query.cat : null;
  const [stateFilter, setStateFilter] = useState<StateFilter | null>(null);
  const [drawer, setDrawer] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ serviceId: string; windowId: string | null } | null>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const setQuery = (patch: Record<string, string | null>) => navigate(location + buildQuery(search, patch), { replace: true });
  const setView = (v: View) => setQuery({ view: v });

  if (!contract.services.length) {
    return <div className="vrt-state-card" data-testid="state-no-services"><p className="vrt-state-copy">No services have been entered for this contract yet.</p></div>;
  }

  // Always derive from fresh query data so drawer/dialog reflect the latest refetch.
  const drawerService = drawer ? contract.services.find((s) => s.id === drawer) ?? null : null;
  const dialogService = dialog ? contract.services.find((s) => s.id === dialog.serviceId) ?? null : null;
  const s = contract.summary;
  const services = filterServices(contract.services, cat, view === "sheet" ? stateFilter : null);
  const tabs: { id: View; label: string }[] = [
    ...(phone ? [] : [{ id: "year" as View, label: "Year" }]),
    { id: "month", label: "Month" },
    { id: "sheet", label: "Contract sheet" },
  ];

  const toggleFilter = (key: StateFilter) => {
    if (stateFilter === key) setStateFilter(null);
    else { setStateFilter(key); setView("sheet"); }
  };
  const nextService = s.nextWindow ? contract.services.find((x) => x.kind === "counted" && x.name === s.nextWindow!.serviceName && x.windows.some((w) => w.state === "upcoming" && w.startDate === s.nextWindow!.startDate)) : undefined;

  const onTabKey = (e: KeyboardEvent, i: number) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const n = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
    setView(n.id);
    tabRefs.current[n.id]?.focus();
  };

  return (
    <>
      <StatStrip
        items={[
          { value: `${s.done} of ${s.countedTotal}`, label: "Done", tone: "done", selected: stateFilter === "done", onClick: () => toggleFilter("done"), testId: "tile-done", valueTestId: "text-summary-done" },
          { value: String(s.open), label: "Open now", tone: "open", selected: stateFilter === "open", onClick: () => toggleFilter("open"), testId: "tile-open", valueTestId: "text-summary-open" },
          { value: String(s.overdue), label: "Overdue", tone: s.overdue > 0 ? "overdue" : "neutral", selected: stateFilter === "overdue", onClick: () => toggleFilter("overdue"), testId: "tile-overdue", valueTestId: "text-summary-overdue" },
          { value: s.nextWindow ? `${s.nextWindow.serviceName} · opens ${fmt(s.nextWindow.startDate)}` : "None this year", label: "Next window", tone: "neutral", compact: true, onClick: nextService ? () => setDrawer(nextService.id) : undefined, testId: "tile-next", valueTestId: "text-summary-next" },
        ]}
      />
      {stateFilter && (
        <p className="sc-filter-line">Showing services with {stateFilter === "open" ? "an open" : stateFilter === "done" ? "a done" : "an overdue"} window. <button type="button" className="sc-link" onClick={() => setStateFilter(null)} data-testid="button-clear-filter">Clear filter</button></p>
      )}

      <Section title="Contract schedule" icon="calendar" tone="teal" className="sc-views-sec" data-testid="card-contract-schedule">
        <div className="sc-controls">
          <div className="sc-tabs" role="tablist" aria-label="Schedule view">
            {tabs.map((t, i) => (
              <button key={t.id} ref={(el) => { tabRefs.current[t.id] = el; }} type="button" role="tab" id={"sc-tab-" + t.id} aria-selected={view === t.id} aria-controls="sc-panel"
                tabIndex={view === t.id ? 0 : -1} className={"sc-tab" + (view === t.id ? " is-on" : "")} onClick={() => setView(t.id)} onKeyDown={(e) => onTabKey(e, i)} data-testid={"tab-" + t.id}>{t.label}</button>
            ))}
          </div>
          <div className="sc-cats" role="group" aria-label="Category">
            <button type="button" className={"sc-pill" + (!cat ? " is-on" : "")} aria-pressed={!cat} onClick={() => setQuery({ cat: null })} data-testid="chip-cat-all">All</button>
            {cats.map((c) => (
              <button key={c} type="button" className={"sc-pill" + (cat === c ? " is-on" : "")} aria-pressed={cat === c} onClick={() => setQuery({ cat: c })} data-testid={"chip-cat-" + c}>
                <span className="sc-dot" style={{ background: catColor(c) }} />{catLabel(c)}
              </button>
            ))}
          </div>
        </div>
        {view !== "sheet" && (
          <div className="sc-legend" aria-label="Legend">
            <span><i className="sc-swatch sc-swatch--upcoming" />Upcoming window</span>
            <span><i className="sc-swatch sc-swatch--open" />Open now</span>
            <span><i className="sc-swatch sc-swatch--overdue" />Overdue</span>
            <span><i className="sc-swatch sc-swatch--done" />Done</span>
            <span><i className="sc-swatch sc-swatch--band" />In season</span>
          </div>
        )}

        <div id="sc-panel" role="tabpanel" aria-labelledby={"sc-tab-" + view}>
          {view === "year" && <YearView contract={contract} services={services} today={today} onOpen={setDrawer} />}
          {view === "month" && <MonthView contract={contract} services={services} today={today} onOpen={setDrawer} />}
          {view === "sheet" && <SheetView contract={contract} services={services} onOpen={setDrawer} onMark={(serviceId, windowId) => setDialog({ serviceId, windowId })} />}
        </div>
      </Section>

      {drawerService && (
        <ServiceDrawer communityId={communityId} contract={contract} service={drawerService} readOnly={readOnly} hidden={!!dialog} retryStore={retryStore}
          onClose={() => setDrawer(null)} onMark={(windowId) => setDialog({ serviceId: drawerService.id, windowId })} notify={notify} />
      )}
      {dialog && dialogService && (
        <MarkDoneDialog communityId={communityId} service={dialogService} canComplete={contract.canComplete} windowId={dialog.windowId} today={today}
          onClose={() => setDialog((current) => current === dialog ? null : current)} notify={notify} />
      )}
    </>
  );
}
