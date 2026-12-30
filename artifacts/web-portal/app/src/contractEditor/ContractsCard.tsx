import { useMemo, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { api, errorMessage } from "../api";
import { addDays, fmt } from "../schedule/model";
import Modal from "./Modal";
import { contractScheduleKey, contractsKey, d10, getContractSchedule, statusOf, useCommunityContracts, useContractorCompanies, type ContractRow } from "./data";
import { shiftYears } from "./state";
import { Section } from "../ui/Section";

const STATUS_LABEL = { current: "Current", upcoming: "Upcoming", ended: "Ended" } as const;

/** Staff-only card under the Schedule views: every contract on this community. */
export function ContractsCard({ communityId, communityName, today }: { communityId: string; communityName: string; today: string }) {
  const contracts = useCommunityContracts(communityId);
  const companies = useContractorCompanies();
  const [open, setOpen] = useState(false);
  const nameOf = (id: string | null) => (id && companies.data?.find((c) => c.id === id)?.name) || "No company";
  return (
    <div className="vrt-cedit">
      <Section
        title="Contracts on this community"
        icon="file"
        tone="navy"
        count={contracts.data ? contracts.data.length : undefined}
        action={
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen(true)} data-testid="button-new-contract">
            + New contract
          </button>
        }
        headingId="ce-ccard-h"
        className="ce-ccard"
        data-testid="card-community-contracts"
      >
        {contracts.isPending ? (
          <div className="ce-skel" aria-label="Loading contracts"><span /><span /></div>
        ) : contracts.isError ? (
          <p className="ce-empty-line">{errorMessage(contracts.error, "Contracts could not load.")} <button type="button" className="sc-link" onClick={() => void contracts.refetch()} data-testid="button-retry-contracts">Retry</button></p>
        ) : !contracts.data.length ? (
          <p className="ce-empty-line">No contracts yet.</p>
        ) : (
          <ul className="ce-clist">
            {contracts.data.map((c) => {
              const st = statusOf(c, today);
              return (
                <li key={c.id} data-testid={"row-contract-" + c.id}>
                  <div className="ce-clist-main">
                    <b>{c.contractType}</b>
                    <small>{nameOf(c.contractorCompanyId)}</small>
                  </div>
                  <span className="ce-clist-dates">{fmt(d10(c.startDate), true)} to {fmt(d10(c.endDate), true)}</span>
                  <span className={"ce-chip ce-chip--" + st} data-testid={"status-contract-" + c.id}>{STATUS_LABEL[st]}</span>
                  <Link href={`/schedule/contract/${c.id}/edit`} className="ce-linkb" data-testid={"link-edit-contract-" + c.id}>Edit</Link>
                </li>
              );
            })}
          </ul>
        )}
      </Section>
      {open && <NewContractDialog communityId={communityId} communityName={communityName} onClose={() => setOpen(false)} />}
    </div>
  );
}

/** For the SC2 empty state: replaces "Open Contracts" for staff. */
export function NewContractLauncher({ communityId, communityName }: { communityId: string; communityName: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="vrt-cedit">
      <button type="button" className="btn btn-primary" onClick={() => setOpen(true)} data-testid="button-new-contract-empty">New contract</button>
      {open && <NewContractDialog communityId={communityId} communityName={communityName} onClose={() => setOpen(false)} />}
    </span>
  );
}

function defaultsFrom(list: ContractRow[]) {
  const latest = [...list].sort((a, b) => d10(b.endDate).localeCompare(d10(a.endDate)))[0];
  if (!latest) return { company: "", start: "", end: "" };
  const start = addDays(d10(latest.endDate), 1);
  return { company: latest.contractorCompanyId ?? "", start, end: addDays(shiftYears(start, 1), -1) };
}

function NewContractDialog({ communityId, communityName, onClose }: { communityId: string; communityName: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [, navigate] = useLocation();
  const contracts = useCommunityContracts(communityId);
  const companies = useContractorCompanies();
  const list = useMemo(() => contracts.data ?? [], [contracts.data]);
  const ready = contracts.isSuccess && companies.isSuccess;
  if (!ready) {
    return (
      <Modal title="New contract" onClose={onClose} testId="dialog-new-contract">
        <p className="ce-sub">{communityName}</p>
        {contracts.isError || companies.isError ? (
          <>
            <p className="ce-err" role="alert">{errorMessage(contracts.error ?? companies.error, "Could not load contracts.")}</p>
            <div className="ce-actions">
              <button type="button" className="btn btn-secondary" onClick={onClose} data-testid="button-cancel-new">Cancel</button>
              <button type="button" className="btn btn-primary" onClick={() => { void contracts.refetch(); void companies.refetch(); }} data-testid="button-retry-new">Retry</button>
            </div>
          </>
        ) : <div className="ce-skel" aria-label="Loading"><span /><span /><span /></div>}
      </Modal>
    );
  }
  return <NewContractForm communityId={communityId} communityName={communityName} list={list} companies={companies.data} onClose={onClose}
    onCreated={(id, copyFrom) => {
      void qc.invalidateQueries({ queryKey: contractsKey(communityId) });
      navigate(`/schedule/contract/${id}/edit` + (copyFrom ? "?copyFrom=" + encodeURIComponent(copyFrom) : ""));
    }} />;
}

function NewContractForm({ communityId, communityName, list, companies, onClose, onCreated }: {
  communityId: string; communityName: string; list: ContractRow[]; companies: { id: string; name: string }[];
  onClose: () => void; onCreated: (id: string, copyFrom: string | null) => void;
}) {
  const def = useMemo(() => defaultsFrom(list), [list]);
  const [title, setTitle] = useState("Landscape Maintenance Contract");
  const [company, setCompany] = useState(def.company && companies.some((c) => c.id === def.company) ? def.company : "");
  const [start, setStart] = useState(def.start);
  const [end, setEnd] = useState(def.end);
  const [from, setFrom] = useState<"copy" | "blank">(list.length ? "copy" : "blank");
  const [source, setSource] = useState(list[0]?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const src = useQuery({ queryKey: contractScheduleKey(source), enabled: from === "copy" && !!source, queryFn: ({ signal }) => getContractSchedule(source, signal) });

  const localError = !title.trim() ? "Enter a title." : !company ? "Choose a contractor company." : !start || !end ? "Enter both dates." : end <= start ? "The contract must end after it starts." : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (localError) { setError(localError); return; }
    setSaving(true);
    setError(null);
    try {
      const created = await api<{ id: string }>("/api/contracts", { method: "POST", body: { communityId, contractType: title.trim(), contractorCompanyId: company, startDate: start, endDate: end } });
      onCreated(created.id, from === "copy" && source ? source : null);
    } catch (err) {
      setError(errorMessage(err, "Could not create the contract."));
      setSaving(false);
    }
  };

  const srcRow = list.find((c) => c.id === source);
  return (
    <Modal title="New contract" onClose={onClose} testId="dialog-new-contract">
      <form onSubmit={submit} noValidate>
        <p className="ce-sub">{communityName}</p>
        <label className="ce-f">Title
          <input className="form-input" value={title} maxLength={120} required onChange={(e) => setTitle(e.target.value)} data-autofocus data-testid="input-new-title" />
        </label>
        <label className="ce-f">Contractor company
          <select className="form-select" value={company} required onChange={(e) => setCompany(e.target.value)} data-testid="select-new-company">
            <option value="">Choose a company</option>
            {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <div className="ce-g2">
          <label className="ce-f">Starts
            <input type="date" className="form-input" value={start} required onChange={(e) => setStart(e.target.value)} data-testid="input-new-start" />
          </label>
          <label className="ce-f">Ends
            <input type="date" className="form-input" value={end} required onChange={(e) => setEnd(e.target.value)} data-testid="input-new-end" />
          </label>
        </div>
        <fieldset className="ce-f ce-fieldset">
          <legend>Services</legend>
          <div className="ce-choice">
            <label className={list.length ? "" : "is-disabled"}>
              <input type="radio" name="ce-from" value="copy" checked={from === "copy"} disabled={!list.length} onChange={() => setFrom("copy")} data-testid="radio-copy" />
              <span>Copy from another contract
                {list.length ? (
                  <>
                    <select className="form-select ce-mt-s" value={source} disabled={from !== "copy"} aria-label="Contract to copy" onChange={(e) => setSource(e.target.value)} data-testid="select-copy-source">
                      {list.map((c) => <option key={c.id} value={c.id}>{c.contractType}, {fmt(d10(c.startDate), true)} to {fmt(d10(c.endDate), true)}</option>)}
                    </select>
                    <small data-testid="text-copy-summary">
                      {from !== "copy" || !srcRow ? "Windows move forward to the new dates."
                        : src.isPending ? "Counting services…"
                        : src.isError ? "Could not read that contract's schedule."
                        : `${src.data.services.length} services, ${(src.data.rates ?? []).length} rates. Windows move forward to the new dates.`}
                    </small>
                  </>
                ) : <small>There is no other contract on this community.</small>}
              </span>
            </label>
            <label>
              <input type="radio" name="ce-from" value="blank" checked={from === "blank"} onChange={() => setFrom("blank")} data-testid="radio-blank" />
              <span>Start blank<small>Add each service yourself.</small></span>
            </label>
          </div>
        </fieldset>
        {error && <p className="ce-err" role="alert" data-testid="text-new-error">{error}</p>}
        <div className="ce-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving} data-testid="button-cancel-new">Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={saving} data-testid="button-create-contract">{saving ? "Creating…" : "Create and edit"}</button>
        </div>
      </form>
    </Modal>
  );
}
