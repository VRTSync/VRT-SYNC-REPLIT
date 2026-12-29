import { useState, type ReactNode } from "react";
import { Icon } from "../shell/icons";
import type { HubCounts } from "./api";
import {
  CATEGORIES, CATEGORY_LABEL, FILTER_LABEL, FILTERS, FINISHED, FINISHED_LABEL, isNarrowed, KIND_LABEL, KINDS, SORT_LABEL, SORTS,
  type Filter, type ListQuery,
} from "./model";

export type Patch = (patch: Partial<Record<keyof ListQuery, string | null>>) => void;

interface ToolbarProps {
  query: ListQuery;
  /** Null until the first load decides the default. */
  filter: Filter | null;
  counts: HubCounts | null;
  needsMe: boolean;
  text: string;
  onText: (text: string) => void;
  onChange: Patch;
  onClear: () => void;
}

function Pill({ label, clear, name }: { label: ReactNode; clear: () => void; name: string }) {
  return (
    <span className="sh-pill" data-testid={"pill-" + name}>
      {label}
      <button type="button" aria-label={"Remove " + name + " filter"} onClick={clear} data-testid={"button-remove-" + name}><Icon name="close" size={11} /></button>
    </span>
  );
}

export function Toolbar({ query, filter, counts, needsMe, text, onText, onChange, onClear }: ToolbarProps) {
  const chips = FILTERS.filter((f) => (needsMe || f !== "needs_me") && (f !== "late" || !!counts?.late || filter === "late"));
  const [open, setOpen] = useState(false);
  const chosen = [query.category, query.kind, query.finished && query.finished !== "all", query.sort].filter(Boolean).length;
  const sorts = SORTS.filter((s) => needsMe || s !== "needs_me");
  return (
    <div className="sh-tools" data-testid="synchub-toolbar">
      <div className="sh-chips" role="group" aria-label="Show">
        {chips.map((f) => (
          <button key={f} type="button" className="sh-chip" aria-pressed={filter === f}
            onClick={() => onChange({ filter: f, finished: null })} data-testid={"chip-" + f}>
            {FILTER_LABEL[f]}
            <span className={"n" + ((f === "needs_me" || f === "late") && counts?.[f] ? " hot" : "")}>{counts ? counts[f] : "–"}</span>
          </button>
        ))}
      </div>
      <div className={"sh-bar2" + (open ? " open" : "")} id="sh-filters">
        <select className="sh-sel" aria-label="Category" value={query.category ?? ""} onChange={(e) => onChange({ category: e.target.value })} data-testid="select-category">
          <option value="">All categories</option>
          {CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
        </select>
        <select className="sh-sel" aria-label="Type" value={query.kind ?? ""} onChange={(e) => onChange({ kind: e.target.value })} data-testid="select-kind">
          <option value="">Both types</option>
          {KINDS.map((k) => <option key={k} value={k}>{k === "service_request" ? "Service Requests" : KIND_LABEL[k]}</option>)}
        </select>
        {filter === "done" && (
          <select className="sh-sel" aria-label="Finished" value={query.finished ?? "all"} onChange={(e) => onChange({ finished: e.target.value === "all" ? null : e.target.value })} data-testid="select-finished">
            {FINISHED.map((f) => <option key={f} value={f}>{FINISHED_LABEL[f]}</option>)}
          </select>
        )}
        <select className="sh-sel sh-sort" aria-label="Sort" value={query.sort ?? sorts[0]} onChange={(e) => onChange({ sort: e.target.value === sorts[0] ? null : e.target.value })} data-testid="select-sort">
          {sorts.map((s) => <option key={s} value={s}>Sort: {SORT_LABEL[s]}</option>)}
        </select>
      </div>
      <div className="sh-find">
        <Icon name="search" size={16} />
        <input type="text" value={text} onChange={(e) => onText(e.target.value)} placeholder="Search #, title or location" aria-label="Search work orders" autoComplete="off" data-testid="input-synchub-search" />
        {text && <button type="button" className="clr" aria-label="Clear search" onClick={() => onText("")} data-testid="button-clear-search"><Icon name="close" size={13} /></button>}
      </div>
      <button type="button" className="sh-filter" aria-expanded={open} aria-controls="sh-filters" onClick={() => setOpen(!open)} data-testid="button-filters">
        <Icon name="settings" size={16} /> Filters{chosen > 0 && <b>{chosen}</b>}
      </button>
      {isNarrowed(query) && (
        <div className="sh-active">
          Showing only:
          {query.category && <Pill name="category" label={CATEGORY_LABEL[query.category]} clear={() => onChange({ category: null })} />}
          {query.kind && <Pill name="type" label={KIND_LABEL[query.kind]} clear={() => onChange({ kind: null })} />}
          {query.finished && query.finished !== "all" && <Pill name="finished" label={FINISHED_LABEL[query.finished]} clear={() => onChange({ finished: null })} />}
          {query.q && <Pill name="search" label={`“${query.q}”`} clear={() => onText("")} />}
          <button type="button" className="linkbtn" onClick={onClear} data-testid="button-clear-all">Clear all</button>
        </div>
      )}
    </div>
  );
}
