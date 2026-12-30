import { useEffect, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { errorMessage } from "../api";
import { useCommunity } from "../community";
import { useMe } from "../session";
import { Icon } from "../shell/icons";
import { PageBand } from "../ui/PageBand";
import { Section } from "../ui/Section";
import { Form, Tile, View } from "../contacts/Panel";
import { dial, matches, pretty, TYPES, typeOf, under, useContacts, type Contact } from "../contacts/model";
import "../styles/invoices.css";
import "../styles/contacts.css";

export default function ContactsPage() {
  const role = useMe().data?.user.role ?? "";
  const allowed = role !== "contractor" && role !== "contractor_manager";
  const canEdit = role === "admin" || role === "property_manager" || role === "hoa_admin";
  const { ready, activeId, active, communities, error, retry, setActive } = useCommunity();
  const [, go] = useLocation();
  const wanted = new URLSearchParams(useSearch()).get("community");
  useEffect(() => {
    if (!ready || !wanted) return;
    if (communities.some((c) => c.id === wanted)) setActive(wanted);
    go("/contacts", { replace: true });
  }, [ready, wanted]);
  const q = useContacts(allowed && ready && !wanted, activeId);
  const [text, setText] = useState("");
  const [open, setOpen] = useState<{ id?: string; form?: boolean } | null>(null);
  const [toast, setToast] = useState("");
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 3500);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    setText("");
    setOpen(null);
  }, [activeId]);

  if (!allowed)
    return (
      <Section title="Contacts" icon="lock" tone="navy">
        <p className="usr-muted-p">Contacts are not part of your account.</p>
      </Section>
    );
  const across = !activeId;
  const nameOf = (c: Contact) => c.communityName ?? communities.find((x) => x.id === c.communityId)?.name ?? "";
  const all = (q.data ?? []).map((c) => ({ ...c, communityName: nameOf(c) }));
  const shown = all.filter((c) => matches(c, text)).sort((a, b) => TYPES.indexOf(typeOf(a)) - TYPES.indexOf(typeOf(b)) || a.name.localeCompare(b.name));
  // One property reads by who they are. All properties reads by property.
  const groups = across
    ? communities.map((p) => ({ key: p.id, heading: p.name, list: shown.filter((c) => c.communityId === p.id) }))
    : TYPES.map((t) => ({ key: t.key, heading: t.heading, list: shown.filter((c) => typeOf(c) === t) }));
  const picked = open?.id ? all.find((c) => c.id === open.id) : undefined;
  const failed = error ?? q.error;
  const card = (c: Contact) => (
    <div key={c.id} className="ct-card" data-type={typeOf(c).key} data-testid={"contact-" + c.id}>
      <button type="button" className="ct-who" onClick={() => setOpen({ id: c.id })} data-testid={"contact-open-" + c.id}>
        <Tile c={c} />
        <span><b>{c.name}</b><small>{under(c) || (across || !c.notes ? typeOf(c).one : c.notes)}</small></span>
      </button>
      <div className="ct-reach">
        {c.phone && <a href={dial(c.phone)} aria-label={`Call ${c.name}, ${pretty(c.phone)}`}><Icon name="phone" size={16} /> {pretty(c.phone)}</a>}
        {c.email && <a href={"mailto:" + c.email} aria-label={"Email " + c.name} title={c.email} className={c.phone ? "ct-mail" : ""}><Icon name="mail" size={16} /> <span>{c.phone ? "Email" : c.email}</span></a>}
      </div>
    </div>
  );
  return (
    <div className="usr-page inv-page ct-page" data-testid="page-contacts">
      <PageBand icon="contact" kicker={active?.name ?? "All properties"} title="Contacts" sub="Who to call, and how to reach them"
        actions={canEdit && !!q.data && <button type="button" className="btn btn-primary" onClick={() => setOpen({ form: true })} data-testid="contact-add"><Icon name="plus" size={16} /> Add contact</button>} />
      {failed && !q.data ? (
        <Section title="Contacts" icon="alert" tone="red">
          <p className="usr-muted-p">{errorMessage(failed, "The contacts could not load.")}</p>
          <button type="button" className="btn btn-primary btn-sm usr-mt-sm" onClick={() => (error ? retry() : void q.refetch())} data-testid="contact-retry">Try again</button>
        </Section>
      ) : !q.data ? (
        <Section title="Contacts" icon="contact" tone="teal" flush>
          <div className="usr-skeleton-list" aria-busy="true" aria-label="Loading contacts">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="usr-skeleton-row"><div className="usr-skel-circle" /><div className="usr-skel-lines"><div className="usr-skel-bar usr-skel-bar--w40" /><div className="usr-skel-bar usr-skel-bar--w25" /></div></div>
            ))}
          </div>
        </Section>
      ) : !all.length ? (
        <Section title="Contacts" icon="contact" tone="teal">
          <div className="usr-empty" data-testid="contact-empty">
            <div className="usr-empty-title">No contacts yet</div>
            <div className="usr-empty-sub">{canEdit ? "Start with who to call after hours, then the board and your vendors." : "Your Property Manager or HOA Admin can add them."}</div>
            {canEdit && <button type="button" className="btn btn-primary ct-first" onClick={() => setOpen({ form: true })}>Add contact</button>}
          </div>
        </Section>
      ) : (
        <>
          <div className="usr-filter-search ct-search">
            <Icon name="search" size={15} className="usr-filter-search-ico" />
            <input type="search" className="usr-input usr-input--search" placeholder="Search contacts" aria-label="Search contacts" value={text} onChange={(e) => setText(e.target.value)} data-testid="contact-search" />
          </div>
          {groups.filter((g) => g.list.length).map((g) => (
            <section key={g.key} className="ct-group" aria-label={g.heading} data-testid={"contact-group-" + g.key}>
              <h2>{g.heading}</h2>
              <div className="ct-cards">{g.list.map(card)}</div>
            </section>
          ))}
          {!shown.length && (
            <div className="ct-nothing" data-testid="contact-nothing"><b>Nothing matches</b><button type="button" className="btn btn-secondary btn-sm" onClick={() => setText("")}>Clear the search</button></div>
          )}
        </>
      )}
      {open?.form && <Form entry={picked} communityId={activeId} properties={communities} close={() => setOpen(picked ? { id: picked.id } : null)} notify={setToast} />}
      {picked && !open?.form && <View key={picked.id} c={picked} canEdit={canEdit} showProperty={across} edit={() => setOpen({ id: picked.id, form: true })} close={() => setOpen(null)} notify={setToast} />}
      {toast && <div className="usr-toast" role="status">{toast}</div>}
    </div>
  );
}
