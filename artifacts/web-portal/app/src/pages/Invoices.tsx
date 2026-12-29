import { useEffect, useMemo, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { errorMessage } from "../api";
import { useCommunity } from "../community";
import { useMe } from "../session";
import { Icon } from "../shell/icons";
import { CategoryTile } from "../synchub/CategoryTile";
import { PlaceFix } from "../place/PlaceQueue";
import { PageBand } from "../ui/PageBand";
import { Section } from "../ui/Section";
import { Add } from "../invoices/Add";
import { Details } from "../invoices/Details";
import { date, filter, money, months, useInvoices, where, type Invoice } from "../invoices/model";
import "../styles/invoices.css";

export default function InvoicesPage() {
  const role = useMe().data?.user.role ?? "";
  const { ready, activeId, active, communities, error, retry, setActive } = useCommunity();
  // Links from a property's page name it. After that the picker at the top is in charge.
  const wanted = new URLSearchParams(useSearch()).get("community");
  const [, navigate] = useLocation();
  useEffect(() => {
    if (!ready || !wanted) return;
    if (communities.some((c) => c.id === wanted)) setActive(wanted);
    navigate("/invoices", { replace: true });
  }, [ready, wanted]);
  const allowed = role !== "contractor";
  const q = useInvoices(activeId, ready && allowed && !wanted);
  const [search, setSearch] = useState("");
  const [contractor, setContractor] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [placing, setPlacing] = useState(false);
  const [toast, setToast] = useState("");
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 3500);
    return () => clearTimeout(timer);
  }, [toast]);
  const clear = () => {
    setSearch("");
    setContractor("");
  };
  useEffect(() => {
    clear();
    setOpen(null);
  }, [activeId]);

  const data = q.data;
  const list = data?.invoices ?? [];
  const groups = useMemo(() => months(filter(list, search, contractor)), [list, search, contractor]);
  const contractors = [...new Set(list.map((i) => i.contractor))].sort();
  const across = !activeId && communities.length > 1;
  const chosen = list.find((i) => i.id === open);
  const failed = error ?? q.error;
  const skeleton = [1, 2, 3, 4, 5].map((n) => (
    <div key={n} className="usr-skeleton-row">
      <div className="usr-skel-circle" />
      <div className="usr-skel-lines"><div className="usr-skel-bar usr-skel-bar--w40" /><div className="usr-skel-bar usr-skel-bar--w25" /></div>
    </div>
  ));

  if (!allowed)
    return (
      <Section title="Invoices" icon="lock" tone="navy">
        <p className="usr-muted-p">Invoices are not part of your account.</p>
      </Section>
    );
  return (
    <div className="usr-page vrt-hub inv-page" data-testid="page-invoices">
      <PageBand icon="dollar" kicker={active?.name ?? "All properties"} title="Invoices"
        sub={role === "contractor_manager" ? "Invoices your company has saved in VRTSync" : "Invoices saved in VRTSync, with the work they were for"}
        actions={data?.canAdd && <button type="button" className="btn btn-primary" onClick={() => setEditing("new")} data-testid="invoice-add">+ Add invoice</button>} />
      {failed && !data ? (
        <Section title="Invoices" icon="alert" tone="red">
          <p className="usr-muted-p">{errorMessage(failed, "The invoices could not load.")}</p>
          <button type="button" className="btn btn-primary btn-sm usr-mt-sm" onClick={() => (error ? retry() : void q.refetch())} data-testid="invoice-retry">Try again</button>
        </Section>
      ) : !data ? (
        <Section title="Invoices" icon="dollar" tone="teal" flush>
          <div className="usr-skeleton-list" aria-busy="true" aria-label="Loading invoices">{skeleton}</div>
        </Section>
      ) : !list.length ? (
        <Section title="Invoices" icon="dollar" tone="teal">
          <div className="usr-empty" data-testid="invoice-empty">
            <div className="usr-empty-title">No invoices here yet</div>
            <div className="usr-empty-sub">When a finished work order comes with an invoice, it shows up here.</div>
          </div>
        </Section>
      ) : (
        <Section title="Invoices" icon="dollar" tone="teal" flush>
          <div className="usr-filters">
            <div className="usr-filter-search">
              <Icon name="search" size={15} className="usr-filter-search-ico" />
              <input type="search" className="usr-input usr-input--search" placeholder="Search by job, place or contractor" aria-label="Search invoices" value={search} onChange={(e) => setSearch(e.target.value)} data-testid="invoice-search" />
            </div>
            {contractors.length > 1 && (
              <select className="usr-select usr-filter-select" aria-label="Contractor" value={contractor} onChange={(e) => setContractor(e.target.value)} data-testid="invoice-contractor">
                <option value="">All contractors</option>
                {contractors.map((c) => <option key={c}>{c}</option>)}
              </select>
            )}
          </div>
          {groups.map((g) => (
            <div key={g.key} className="inv-month" role="group" aria-label={g.label}>
              <h3>{g.label}</h3>
              {g.items.map((i) => <Row key={i.id} i={i} across={across} mine={role === "contractor_manager"} open={() => setOpen(i.id)} />)}
            </div>
          ))}
          {groups.length ? (
            <p className="inv-foothint" data-testid="invoice-hint">These are the invoices saved in VRTSync. There may be others that were never added here.</p>
          ) : (
            <div className="usr-empty">
              <div className="usr-empty-title">Nothing matches</div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={clear}>Show all invoices</button>
            </div>
          )}
        </Section>
      )}
      {chosen && placing && <PlaceFix kind="work_order" id={chosen.id} close={() => setPlacing(false)} toast={setToast} />}
      {chosen && !editing && !placing && <Details key={chosen.id} i={chosen} canPlace={!!data?.canPlace} place={() => setPlacing(true)} close={() => setOpen(null)} edit={() => setEditing(chosen.id)} notify={setToast} />}
      {editing && data && (
        <Add key={editing} entry={list.find((i) => i.id === editing)} today={data.today} properties={communities} communityId={activeId} staff={data.canPlace} contractors={data.contractors} close={() => setEditing(null)} notify={setToast} />
      )}
      {toast && <div className="usr-toast" role="status">{toast}</div>}
    </div>
  );
}

function Row({ i, across, mine, open }: { i: Invoice; across: boolean; mine: boolean; open: () => void }) {
  const under = [across && i.communityName, !mine && i.contractor, where(i)].filter(Boolean).join(" · ");
  return (
    <button type="button" className="inv-row" onClick={open} data-testid={"invoice-" + i.id}>
      <span className="inv-day"><b>{date(i.invoiceDate, { day: "numeric" })}</b><small>{date(i.invoiceDate, { month: "short" })}</small></span>
      <CategoryTile row={i} />
      <span className="inv-main"><b>{i.title}</b><small>{under}</small></span>
      <span className="inv-end">{i.amount != null && money(i.amount)}</span>
    </button>
  );
}
