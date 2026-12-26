import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useParams, useSearch } from "wouter";
import { api, ApiError, errorMessage } from "../api";
import { useCommunity } from "../community";
import { useMe } from "../session";
import { scheduleKey, type ScheduleResponse } from "../schedule/api";
import { addDays, fmt } from "../schedule/model";
import {OverlapReason, useOverlap, type ScheduleExtras} from "../contractEditor/OverlapReason";
import ServiceCard from "../contractEditor/ServiceCard";
import RatesTable from "../contractEditor/RatesTable";
import CheckPanel from "../contractEditor/CheckPanel";
import Modal from "../contractEditor/Modal";
import {
  companiesKey, contractKey, contractScheduleKey, contractsKey, d10, getContract, getContractSchedule, openInNewTab, uploadPdf,
  useCommunityContracts, useContractorCompanies,
} from "../contractEditor/data";
import {
  copyFrom, emptyService, EARLY_DAYS, fromSchedule, reducer, snapshot, stats, toPayload, validate,
  type Draft, type DraftContract, type DraftService,
} from "../contractEditor/state";

const MAX_PDF = 25 * 1024 * 1024;

function Page({ children }: { children: ReactNode }) {
  return <section className="vrt-page vrt-sched vrt-cedit" aria-labelledby="ce-title">{children}</section>;
}

export default function ContractEditorPage() {
  const params = useParams<{ contractId: string }>();
  const me = useMe();
  if (me.isPending) return <Page><h1 id="ce-title" className="ce-sr">Edit contract schedule</h1><EditorSkeleton /></Page>;
  if (me.isError) {
    return <Page><div className="page-header"><h1 id="ce-title">Edit contract schedule</h1></div>
      <div className="vrt-state-card"><p className="vrt-state-copy">{errorMessage(me.error)}</p>
        <button type="button" className="btn btn-primary" onClick={() => void me.refetch()} data-testid="button-retry-me">Retry</button></div></Page>;
  }
  // Staff check happens before any contract data call.
  if (me.data.user.role === "contractor") {
    return (
      <Page>
        <div className="page-header"><h1 id="ce-title" data-testid="text-page-title">Schedule</h1></div>
        <div className="vrt-state-card" data-testid="state-crew-schedule-unavailable">
          <p className="vrt-state-copy">The contract schedule is kept by your Account Manager.</p>
          <Link href="/" className="btn btn-primary" data-testid="link-back-dashboard">Back to dashboard</Link>
        </div>
      </Page>
    );
  }
  if (me.data.user.role !== "admin") {
    return (
      <Page>
        <h1 id="ce-title" className="ce-sr">Edit contract schedule</h1>
        <div className="ce-deny" data-testid="state-staff-only">
          <h2>Only VRTSync staff can edit contract schedules</h2>
          <p>You can see this contract on the Schedule. If something on it is wrong, contact VRTSync.</p>
          <Link href="/schedule" className="btn btn-primary" data-testid="link-go-schedule">Go to Schedule</Link>
        </div>
      </Page>
    );
  }
  return <Editor key={params.contractId} contractId={params.contractId} />;
}

function EditorSkeleton() {
  return (
    <div className="ce-loading" data-testid="state-loading" aria-label="Loading contract">
      <div className="ce-skel ce-skel--title"><span /><span /></div>
      <div className="ce-ed">
        <div><div className="ce-card ce-skel"><span /><span /><span /></div><div className="ce-card ce-skel"><span /><span /><span /><span /></div></div>
        <div className="ce-card ce-skel"><span /><span /></div>
      </div>
    </div>
  );
}

type Pending = { kind: "href"; href: string } | { kind: "route"; to: string } | { kind: "back" };
interface Note { id: number; text: string; undo?: () => void }

function Editor({ contractId }: { contractId: string }) {
  const qc = useQueryClient();
  const [location, navigate] = useLocation();
  const search = useSearch();
  const copySource = new URLSearchParams(search).get("copyFrom");
  const { activeId, setActive, communities } = useCommunity();

  const detailsQ = useQuery({ queryKey: contractKey(contractId), queryFn: ({ signal }) => getContract(contractId, signal), refetchOnWindowFocus: false });
  const schedQ = useQuery({ queryKey: contractScheduleKey(contractId), queryFn: ({ signal }) => getContractSchedule(contractId, signal), refetchOnWindowFocus: false });
  const companiesQ = useContractorCompanies();
  const communityId = detailsQ.data?.communityId ?? "";
  const communityName = communities.find((c) => c.id === communityId)?.name ?? "";
  const othersQ = useCommunityContracts(communityId, !!communityId);

  const [draft, dispatch] = useReducer(reducer, null as Draft | null);
  const [base, setBase] = useState<Draft | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedOnce, setSavedOnce] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [copyLoading, setCopyLoading] = useState(false);
  const [picker, setPicker] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfName, setPdfName] = useState<string | null>(null);
  const initFor = useRef<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const notify = useCallback((text: string, undo?: () => void) => setNote({ id: Date.now() + Math.random(), text, undo }), []);
  useEffect(() => {
    if (!note) return;
    const t = window.setTimeout(() => setNote(null), 6000);
    return () => window.clearTimeout(t);
  }, [note]);

  // Keep the shell's community switcher on this contract's community.
  useEffect(() => {
    if (communityId && activeId !== communityId && communities.some((c) => c.id === communityId)) setActive(communityId);
  }, [communityId, activeId, communities, setActive]);

  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const locationRef = useRef(location);
  locationRef.current = location;

  // Initialise once per contract (refetches never overwrite the draft). ?copyFrom loads a copy as unsaved changes.
  useEffect(() => {
    const d = detailsQ.data, sc = schedQ.data;
    if (!d || !sc || initFor.current === contractId) return;
    initFor.current = contractId;
    const contract: DraftContract = {
      title: d.contractType ?? sc.title ?? "",
      startDate: d10(d.startDate || sc.startDate),
      endDate: d10(d.endDate || sc.endDate),
      companyId: d.contractorCompanyId ?? sc.company?.id ?? "",
      extraContractorReason: (sc as ScheduleExtras).extraContractorReason ?? "",
      pdfObjectKey: d.pdfObjectKey ?? null,
    };
    const loaded = fromSchedule(contract, sc);
    setBase(loaded);
    dispatch({ type: "reset", draft: loaded });
    if (!copySource) return;
    setCopyLoading(true);
    getContract(copySource)
      .then((source) => {
        if (source.communityId !== d.communityId || source.id === contractId) throw new Error("Choose another contract on this community.");
        return getContractSchedule(copySource);
      })
      .then((src) => {
        const c = copyFrom(src, contract.startDate);
        dispatch({ type: "copy", services: c.services, rates: c.rates });
        navigateRef.current(locationRef.current, { replace: true }); // remove copyFrom only after loading
        notify(`Copied ${c.services.length} services and ${c.rates.length} rates. Windows moved forward ${c.years} year${Math.abs(c.years) === 1 ? "" : "s"}. Check the windows, then save.`);
      })
      .catch((err) => setCopyError(errorMessage(err, "Could not copy the other contract.")))
      .finally(() => setCopyLoading(false));
  }, [detailsQ.data, schedQ.data, contractId, copySource, notify]);

  const overlap = useOverlap(contractId, draft, schedQ.data as ScheduleExtras | undefined);
  const problems = useMemo(() => (draft ? validate(draft, overlap.categories) : []), [draft, overlap.categories]);
  const dirty = useMemo(() => !!draft && !!base && snapshot(draft) !== snapshot(base), [draft, base]);

  /* ---------- leave protection ---------- */
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const bypass = useRef(false);
  const sentinel = useRef(false);

  useEffect(() => {
    const onBefore = (e: BeforeUnloadEvent) => {
      if (!dirtyRef.current || bypass.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    const onClick = (e: MouseEvent) => {
      if (!dirtyRef.current || bypass.current || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      e.preventDefault();
      e.stopPropagation();
      setPending({ kind: "href", href: url.pathname + url.search + url.hash });
    };
    const onPop = (e: PopStateEvent) => {
      if (bypass.current) return;
      if (dirtyRef.current) {
        e.stopImmediatePropagation();
        window.history.pushState({ vrtCeditGuard: true }, "", "/app" + locationRef.current);
        sentinel.current = true;
        setPending({ kind: "back" });
      } else if (sentinel.current) {
        sentinel.current = false; // consumed the guard entry; continue the user's back step
        window.history.back();
      }
    };
    window.addEventListener("beforeunload", onBefore);
    document.addEventListener("click", onClick, true);
    window.addEventListener("popstate", onPop, true);
    return () => {
      window.removeEventListener("beforeunload", onBefore);
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("popstate", onPop, true);
    };
  }, []);

  useEffect(() => {
    if (dirty && !sentinel.current) {
      window.history.pushState({ vrtCeditGuard: true }, "", window.location.href);
      sentinel.current = true;
    }
  }, [dirty]);

  const go = (to: string) => { if (dirtyRef.current) setPending({ kind: "route", to }); else navigate(to); };
  const proceed = () => {
    const p = pending;
    setPending(null);
    if (!p) return;
    bypass.current = true;
    if (p.kind === "back") { window.history.go(-2); return; }
    if (p.kind === "route") { navigate(p.to); return; }
    if (p.href === "/app" || p.href.startsWith("/app/") || p.href.startsWith("/app?")) navigate(p.href.slice(4) || "/");
    else window.location.assign(p.href);
  };

  /* ---------- actions ---------- */
  const addService = () => {
    const s = emptyService();
    dispatch({ type: "addService", service: s });
    setOpen(s.key);
    setFocusKey(s.key);
  };
  const removeService = (s: DraftService) => {
    if (!draft) return;
    const index = draft.services.findIndex((x) => x.key === s.key);
    dispatch({ type: "removeService", key: s.key });
    if (open === s.key) setOpen(null);
    notify(`Removed ${s.name.trim() || "New service"}. It is deleted when you save.`, () => {
      dispatch({ type: "restoreService", service: s, index });
      setNote(null);
    });
  };
  const goProblem = (key: string) => {
    setOpen(key);
    window.requestAnimationFrame(() => document.getElementById("ce-svc-" + key)?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const copyInto = async (sourceId: string) => {
    if (!draft) return;
    setPicker(false);
    setCopyLoading(true);
    setCopyError(null);
    try {
      const src = await getContractSchedule(sourceId);
      const c = copyFrom(src, draft.contract.startDate);
      dispatch({ type: "copy", services: c.services, rates: c.rates });
      notify(`Copied ${c.services.length} services and ${c.rates.length} rates. Windows moved forward ${c.years} year${Math.abs(c.years) === 1 ? "" : "s"}. Check the windows, then save.`);
    } catch (err) {
      setCopyError(errorMessage(err, "Could not copy the other contract."));
    } finally {
      setCopyLoading(false);
    }
  };
  const onPdf = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setPdfError(null);
    if ((file.type && file.type !== "application/pdf") || !/\.pdf$/i.test(file.name)) { setPdfError("Choose a PDF file."); return; }
    if (file.size > MAX_PDF) { setPdfError("The PDF is larger than 25 MB."); return; }
    setPdfBusy(true);
    try {
      const key = await uploadPdf(file);
      dispatch({ type: "contract", patch: { pdfObjectKey: key } });
      setPdfName(file.name);
    } catch (err) {
      setPdfError(errorMessage(err, "PDF upload failed."));
    } finally {
      setPdfBusy(false);
    }
  };
  const reload = async () => {
    setSaving(true);
    try {
      const [details, schedule] = await Promise.all([detailsQ.refetch(), schedQ.refetch()]);
      if (details.error || schedule.error) throw details.error ?? schedule.error;
      if (!details.data || !schedule.data) throw new Error("Could not reload the contract.");
      const d = details.data;
      const next = fromSchedule({ title: d.contractType, startDate: d10(d.startDate), endDate: d10(d.endDate),
        extraContractorReason: (schedule.data as ScheduleExtras).extraContractorReason ?? "",
        companyId: d.contractorCompanyId ?? "", pdfObjectKey: d.pdfObjectKey }, schedule.data);
      setBase(next);
      dispatch({ type: "reset", draft: next });
      setSaveError(null);
      setOpen(null);
      setPdfName(null);
    } catch (err) {
      setSaveError(errorMessage(err, "Could not reload the contract."));
    } finally {
      setSaving(false);
    }
  };
  const save = async () => {
    if (!draft || overlap.checking || problems.length || !dirty || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      const res = await api<ScheduleResponse>(`/api/contracts/${encodeURIComponent(contractId)}/schedule`, { method: "PUT", body: toPayload(draft) });
      const sc = res.contracts.find((c) => c.id === contractId) ?? res.contracts[0];
      const next = fromSchedule({
        title: sc?.title ?? draft.contract.title.trim(),
        startDate: sc?.startDate ?? draft.contract.startDate,
        endDate: sc?.endDate ?? draft.contract.endDate,
        companyId: sc?.company?.id ?? draft.contract.companyId,
        extraContractorReason: draft.contract.extraContractorReason.trim(),
        pdfObjectKey: draft.contract.pdfObjectKey,
      }, sc ?? null);
      setBase(next);
      dispatch({ type: "reset", draft: next });
      if (open) {
        const i = draft.services.findIndex((s) => s.key === open);
        setOpen(i >= 0 ? next.services[i]?.key ?? null : null);
      }
      setSavedOnce(true);
      if (sc) qc.setQueryData(contractScheduleKey(contractId), sc);
      const st = stats(next);
      notify(`Schedule saved: ${st.services} services, ${st.counted} counted windows.`);
      if (communityId) {
        void qc.invalidateQueries({ queryKey: scheduleKey(communityId) });
        void qc.invalidateQueries({ queryKey: contractsKey(communityId) });
      }
      void qc.invalidateQueries({ queryKey: contractKey(contractId) });
    } catch (err) {
      setSaveError(errorMessage(err, "The schedule could not be saved."));
    } finally {
      setSaving(false);
    }
  };

  /* ---------- render ---------- */
  const back = (
    <div className="ce-crumb">
      <Link href="/schedule" className="ce-crumb-link" data-testid="link-breadcrumb-schedule">← Schedule</Link>
      {communityName && <><span aria-hidden="true">/</span><span>{communityName}</span></>}
    </div>
  );
  const anyError = detailsQ.error ?? schedQ.error;
  if (anyError) {
    const notFound = anyError instanceof ApiError && anyError.status === 404;
    const forbidden = anyError instanceof ApiError && anyError.status === 403;
    return (
      <Page>
        {back}
        <div className="page-header"><h1 id="ce-title">Edit contract schedule</h1></div>
        <div className="vrt-state-card" data-testid={notFound ? "state-not-found" : "state-error"}>
          <p className="vrt-state-copy">{notFound ? "This contract was not found." : forbidden ? "You don't have access to this contract." : errorMessage(anyError)}</p>
          {notFound || forbidden
            ? <Link href="/schedule" className="btn btn-secondary" data-testid="link-back-schedule">Back to Schedule</Link>
            : <button type="button" className="btn btn-primary" onClick={() => { void detailsQ.refetch(); void schedQ.refetch(); }} data-testid="button-retry">Retry</button>}
        </div>
      </Page>
    );
  }
  if (!draft || !detailsQ.data) return <Page>{back}<h1 id="ce-title" className="ce-sr">Edit contract schedule</h1><EditorSkeleton /></Page>;

  const c = draft.contract;
  const st = stats(draft);
  const companies = companiesQ.data ?? [];
  const companyName = companies.find((x) => x.id === c.companyId)?.name ?? (c.companyId ? "Inactive company" : "No company");
  const svcProblem = new Set(problems.filter((p) => p.serviceKey).map((p) => p.serviceKey!));
  const others = (othersQ.data ?? []).filter((x) => x.id !== contractId);
  const markedDoneError = !!saveError && /marked done/i.test(saveError);
  const pdfLabel = pdfName ?? (c.pdfObjectKey ? (c.pdfObjectKey === base?.contract.pdfObjectKey ? "Contract PDF" : "New PDF") : null);
  const datesOk = !!c.startDate && !!c.endDate;

  const contractCard = (
    <section className="ce-card" aria-labelledby="ce-contract-h" data-testid="card-contract">
      <h2 id="ce-contract-h">Contract</h2>
      <p className="ce-sub">{communityName}</p>
      <div className="ce-g4">
        <label className="ce-f">Title
          <input className="form-input" value={c.title} maxLength={120} required aria-invalid={!c.title.trim()} onChange={(e) => dispatch({ type: "contract", patch: { title: e.target.value } })} data-testid="input-contract-title" />
        </label>
        <label className="ce-f">Starts
          <input type="date" className="form-input" value={c.startDate} required onChange={(e) => dispatch({ type: "contract", patch: { startDate: e.target.value } })} data-testid="input-contract-start" />
        </label>
        <label className="ce-f">Ends
          <input type="date" className="form-input" value={c.endDate} required aria-invalid={datesOk && c.endDate <= c.startDate} onChange={(e) => dispatch({ type: "contract", patch: { endDate: e.target.value } })} data-testid="input-contract-end" />
        </label>
      </div>
      <div className="ce-g2 ce-mt">
        <label className="ce-f">Contractor company
          <select className="form-select" value={c.companyId} required onChange={(e) => dispatch({ type: "contract", patch: { companyId: e.target.value } })} disabled={companiesQ.isPending} data-testid="select-contract-company">
            <option value="">{companiesQ.isPending ? "Loading companies…" : "Choose a company"}</option>
            {companies.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            {c.companyId && companiesQ.isSuccess && !companies.some((x) => x.id === c.companyId) && <option value={c.companyId}>Inactive company</option>}
          </select>
          {companiesQ.isError && <span className="ce-h ce-h--err">Companies could not load. <button type="button" className="sc-link" onClick={() => void qc.invalidateQueries({ queryKey: companiesKey })} data-testid="button-retry-companies">Retry</button></span>}
        </label>
        <div className="ce-f">Contract PDF
          <div className="ce-pdf">
            {c.pdfObjectKey ? (
              <>
                <span className="ce-pdf-name" data-testid="text-pdf-name">{pdfLabel}</span>
                <button type="button" className="ce-linkb" onClick={() => openInNewTab(c.pdfObjectKey!)} data-testid="button-view-pdf">View</button>
                <button type="button" className="ce-linkb" disabled={pdfBusy} onClick={() => fileRef.current?.click()} data-testid="button-replace-pdf">{pdfBusy ? "Uploading…" : "Replace"}</button>
              </>
            ) : (
              <>
                <button type="button" className="btn btn-secondary btn-sm" disabled={pdfBusy} onClick={() => fileRef.current?.click()} data-testid="button-upload-pdf">{pdfBusy ? "Uploading…" : "Upload PDF"}</button>
                <span className="ce-muted">No file</span>
              </>
            )}
            <input ref={fileRef} type="file" accept="application/pdf,.pdf" hidden onChange={onPdf} data-testid="input-pdf-file" />
          </div>
          {pdfError && <span className="ce-h ce-h--err" role="alert" data-testid="text-pdf-error">{pdfError}</span>}
        </div>
      </div>
      {overlap.rows.length > 0 && <OverlapReason {...overlap} value={c.extraContractorReason}
        change={extraContractorReason=>dispatch({ type:"contract", patch:{extraContractorReason} })} />}
      {datesOk && (
        <div className="ce-hint" data-testid="text-contract-hint">
          Every window must end between {fmt(c.startDate, true)} and {fmt(c.endDate, true)}. A window may start up to {EARLY_DAYS} days earlier (earliest {fmt(addDays(c.startDate, -EARLY_DAYS), true)}), for work like a fall winterization that begins before the contract year.
        </div>
      )}
    </section>
  );

  const servicesCard = (
    <section className="ce-card" aria-labelledby="ce-services-h" data-testid="card-services">
      <div className="ce-row-between">
        <div>
          <h2 id="ce-services-h">Services</h2>
          <p className="ce-sub">{st.services} services · {st.counted} counted windows{st.onRequest ? ` · ${st.onRequest} on request` : ""}</p>
        </div>
        {draft.services.length > 0 && <button type="button" className="btn btn-secondary btn-sm" onClick={addService} data-testid="button-add-service">+ Add service</button>}
      </div>
      {copyLoading && <div className="ce-skel" aria-label="Copying"><span /><span /><span /></div>}
      {copyError && <p className="ce-err" role="alert" data-testid="text-copy-error">{copyError}</p>}
      {!copyLoading && (draft.services.length ? draft.services.map((s, i) => (
        <ServiceCard communityId={communityId} key={s.key} service={s} index={i} count={draft.services.length} open={open === s.key} hasProblem={svcProblem.has(s.key)}
          focusName={focusKey === s.key} contract={c} dispatch={dispatch} onToggle={() => setOpen(open === s.key ? null : s.key)}
          onRemove={() => removeService(s)} onFocused={() => setFocusKey(null)} />
      )) : (
        <div className="ce-empty" data-testid="state-no-services">
          <h2>No services yet</h2>
          <p>Add each service from the contract, or copy them from another contract.</p>
          <div className="ce-empty-acts">
            <button type="button" className="btn btn-primary" onClick={addService} data-testid="button-add-service-empty">+ Add service</button>
            <button type="button" className="btn btn-secondary" onClick={() => setPicker(true)} disabled={!communityId} data-testid="button-copy-empty">Copy from another contract</button>
          </div>
        </div>
      ))}
    </section>
  );

  const saveLabel = problems.length ? `Fix ${problems.length} problem${problems.length > 1 ? "s" : ""} to save` : saving ? "Saving…" : "Save schedule";
  return (
    <Page>
      {back}
      <div className="page-header sc-header">
        <div>
          <h1 id="ce-title" data-testid="text-page-title">Edit contract schedule</h1>
          <p className="sc-meta" data-testid="text-editor-meta">
            <strong>{communityName}</strong> · {c.title || "Untitled"}{datesOk && <> · {fmt(c.startDate, true)} – {fmt(c.endDate, true)}</>} · <strong>{companyName}</strong>
          </p>
        </div>
      </div>
      <div className="ce-ed">
        <div className="ce-main">
          <fieldset className="ce-edit-fields" disabled={saving || copyLoading || pdfBusy}>
          {contractCard}
          {servicesCard}
          <RatesTable rates={draft.rates} dispatch={dispatch} />
          </fieldset>
          {saveError && (
            <div className="ce-banner" role="alert" data-testid="banner-save-error">
              <span>{saveError}</span>
              {markedDoneError && <button type="button" className="sc-link" onClick={() => void reload()} data-testid="button-reload">Reload</button>}
            </div>
          )}
          <div className="ce-savebar" data-testid="bar-save">
            <span className="ce-save-state" data-testid="text-save-state">
              {dirty ? <><b className="ce-amber" aria-hidden="true">●</b> Unsaved changes</> : savedOnce ? "All changes saved" : "No changes"}
            </span>
            <div className="ce-save-acts">
              {dirty
                ? <button type="button" className="btn btn-secondary" onClick={() => { if (base) dispatch({ type: "reset", draft: base }); setSaveError(null); }} disabled={saving} data-testid="button-discard">Discard</button>
                : <button type="button" className="btn btn-secondary" onClick={() => go("/schedule")} data-testid="button-back-schedule">Back to Schedule</button>}
              <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={saving || copyLoading || pdfBusy || overlap.checking || problems.length > 0 || !dirty} data-testid="button-save">{saveLabel}</button>
            </div>
          </div>
        </div>
        <CheckPanel counts={st} problems={problems} onGo={goProblem} />
      </div>

      {picker && (
        <Modal title="Copy from another contract" onClose={() => setPicker(false)} testId="dialog-copy-picker">
          <p className="ce-sub">Services and rates are copied with their windows moved to this contract's year. Done marks never copy.</p>
          {othersQ.isPending ? <div className="ce-skel"><span /><span /></div>
            : othersQ.isError ? <p className="ce-err">{errorMessage(othersQ.error)}</p>
            : !others.length ? <p className="ce-empty-line">There is no other contract on this community.</p>
            : (
              <ul className="ce-pick-list">
                {others.map((o) => (
                  <li key={o.id}>
                    <button type="button" onClick={() => void copyInto(o.id)} data-testid={"button-copy-source-" + o.id}>
                      <b>{o.contractType}</b><small>{fmt(d10(o.startDate), true)} – {fmt(d10(o.endDate), true)}</small>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          <div className="ce-actions"><button type="button" className="btn btn-secondary" onClick={() => setPicker(false)} data-testid="button-cancel-copy">Cancel</button></div>
        </Modal>
      )}
      {pending && (
        <Modal title="Discard your changes?" onClose={() => setPending(null)} testId="dialog-leave">
          <p className="ce-sub">Your edits to this schedule have not been saved.</p>
          <div className="ce-actions">
            <button type="button" className="btn btn-secondary" onClick={() => setPending(null)} data-autofocus data-testid="button-keep-editing">Keep editing</button>
            <button type="button" className="btn btn-primary ce-btn-danger" onClick={proceed} data-testid="button-confirm-discard">Discard</button>
          </div>
        </Modal>
      )}
      {note && (
        <div className="sc-toast" role="status" data-testid="toast-editor">
          <span>{note.text}</span>
          {note.undo && <button type="button" className="ce-toast-undo" onClick={note.undo} data-testid="button-undo-remove">Undo</button>}
          <button type="button" className="sc-x" aria-label="Dismiss" onClick={() => setNote(null)} data-testid="button-dismiss-toast">×</button>
        </div>
      )}
    </Page>
  );
}
