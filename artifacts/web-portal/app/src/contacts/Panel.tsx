import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, errorMessage } from "../api";
import type { CommunityRef } from "../session";
import { Icon } from "../shell/icons";
import { Drawer } from "../invoices/Drawer";
import { dial, initials, pretty, TYPES, typeOf, under, type Contact } from "./model";

export const Tile = ({ c }: { c: Contact }) => (
  <span className="ct-tile" data-type={typeOf(c).key} aria-hidden="true">{typeOf(c).key === "Emergency" ? <Icon name="alert" size={20} /> : initials(c.name)}</span>
);

export function View({ c, canEdit, showProperty, edit, close, notify }: {
  c: Contact;
  canEdit: boolean;
  showProperty: boolean;
  edit: () => void;
  close: () => void;
  notify: (text: string) => void;
}) {
  const client = useQueryClient();
  const [sure, setSure] = useState(false);
  const remove = useMutation({
    mutationFn: () => api("/api/contacts/" + encodeURIComponent(c.id), { method: "DELETE" }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["contacts"] });
      notify("Contact removed");
      close();
    },
  });
  const rows = [["Type", typeOf(c).one], ["Role", c.title], ["Company", c.company], ["Property", showProperty && c.communityName]].filter((r) => r[1]) as [string, string][];
  return (
    <Drawer title={c.name} sub={under(c) || typeOf(c).one} icon={<Tile c={c} />} close={close} testId="contact-view">
      <div className="inv-links">
        {c.phone && (
          <a className="inv-link inv-link--main" href={dial(c.phone)} data-testid="contact-call">
            <span className="inv-ico"><Icon name="phone" size={18} /></span><span><b>{pretty(c.phone)}</b><small>Call</small></span><i aria-hidden="true">›</i>
          </a>
        )}
        {c.email && (
          <a className="inv-link" href={"mailto:" + c.email} data-testid="contact-email">
            <span className="inv-ico"><Icon name="mail" size={18} /></span><span><b>{c.email}</b><small>Email</small></span><i aria-hidden="true">›</i>
          </a>
        )}
      </div>
      <dl className="inv-facts">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {c.notes && <div className="inv-note"><b>Notes</b><p>{c.notes}</p></div>}
      {canEdit && !sure && (
        <div className="inv-more">
          <button type="button" className="inv-edit" onClick={edit} data-testid="contact-edit">Edit</button>
          <button type="button" className="inv-edit ct-remove" onClick={() => setSure(true)} data-testid="contact-remove">Remove</button>
        </div>
      )}
      {sure && (
        <div className="usr-notice usr-notice--red ct-sure" role="alert">
          <span>Remove <b>{c.name}</b>? This can't be undone.</span>
          {remove.isError && <span>{errorMessage(remove.error)}</span>}
          <span className="usr-form-actions">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSure(false)}>Keep</button>
            <button type="button" className="usr-btn-danger" disabled={remove.isPending} onClick={() => remove.mutate()} data-testid="contact-remove-yes">{remove.isPending ? "Removing" : "Remove"}</button>
          </span>
        </div>
      )}
    </Drawer>
  );
}

export function Form({ entry, communityId, properties, close, notify }: {
  entry?: Contact;
  communityId: string | null;
  properties: CommunityRef[];
  close: () => void;
  notify: (text: string) => void;
}) {
  const client = useQueryClient();
  const [d, setD] = useState({
    communityId: entry?.communityId ?? communityId ?? (properties.length === 1 ? properties[0].id : ""),
    name: entry?.name ?? "", title: entry?.title ?? "", company: entry?.company ?? "", phone: entry?.phone ?? "", email: entry?.email ?? "",
    contactType: entry?.contactType ?? "", notes: entry?.notes ?? "",
  });
  const [tried, setTried] = useState(false);
  const set = (patch: Partial<typeof d>) => setD((x) => ({ ...x, ...patch }));
  const wrong = {
    communityId: !d.communityId && "Pick the property.",
    name: !d.name.trim() && "Enter a name.",
    contactType: !d.contactType && "Pick a type.",
    phone: !d.phone.trim() && !d.email.trim() ? "Add a phone number or an email." : !!d.phone.trim() && !/\d{3}/.test(d.phone) && "Check the phone number.",
    email: !!d.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email.trim()) && "Check the email.",
  };
  const save = useMutation({
    mutationFn: () =>
      api("/api/contacts" + (entry ? "/" + encodeURIComponent(entry.id) : ""), {
        method: entry ? "PUT" : "POST",
        body: {
          ...(entry ? {} : { communityId: d.communityId }), name: d.name.trim(), contactType: d.contactType,
          title: d.title.trim() || null, company: d.company.trim() || null, phone: d.phone.trim() ? pretty(d.phone) : null, email: d.email.trim() || null, notes: d.notes.trim() || null,
        },
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["contacts"] });
      notify(entry ? "Changes saved" : "Contact added");
      close();
    },
  });
  const bad = (key: keyof typeof wrong) => (tried && wrong[key] ? <small className="inv-bad" role="alert">{wrong[key]}</small> : null);
  const input = (key: "name" | "title" | "company" | "phone" | "email", label: string, more: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="usr-field">{label}
      <input className="usr-input" maxLength={200} value={d[key]} onChange={(e) => set({ [key]: e.target.value })} data-testid={"contact-" + key} {...more} />
      {key in wrong && bad(key as keyof typeof wrong)}
    </label>
  );
  return (
    <Drawer title={entry ? "Edit contact" : "Add a contact"} sub={entry ? entry.name : "Someone people on this property may need to reach"}
      icon={<span className="inv-ico inv-ico--band"><Icon name="contact" size={20} /></span>} close={close} testId="contact-form"
      foot={
        <button type="button" className="btn btn-primary" disabled={save.isPending} data-testid="contact-save" onClick={() => (Object.values(wrong).some(Boolean) ? setTried(true) : save.mutate())}>
          {save.isPending ? "Saving" : entry ? "Save changes" : "Add contact"}
        </button>
      }>
      {!entry && !communityId && properties.length > 1 && (
        <label className="usr-field">Property
          <select className="usr-select" value={d.communityId} onChange={(e) => set({ communityId: e.target.value })} data-testid="contact-property">
            <option value="">Pick a property</option>
            {properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          {bad("communityId")}
        </label>
      )}
      {input("name", "Name", { placeholder: "Person, company or service" })}
      <div className="usr-field" role="radiogroup" aria-label="Type">Type
        <div className="usr-chips ct-types">
          {TYPES.map((t) => (
            <button key={t.key} type="button" role="radio" aria-checked={d.contactType === t.key} className={"usr-chip" + (d.contactType === t.key ? " is-active" : "")} onClick={() => set({ contactType: t.key })} data-testid={"contact-type-" + t.key}>{t.one}</button>
          ))}
        </div>
        {bad("contactType")}
      </div>
      {input("phone", "Phone", { type: "tel", autoComplete: "off" })}
      {input("email", "Email", { type: "email", autoComplete: "off" })}
      <div className="inv-two">
        {input("title", "Role (optional)")}
        {input("company", "Company (optional)")}
      </div>
      <label className="usr-field">Notes (optional)
        <textarea className="usr-input" rows={3} maxLength={1000} value={d.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Hours, account number, when to call" data-testid="contact-notes" />
        <small className="ct-hint">Everyone who can open this property's contacts can read this.</small>
      </label>
      {save.isError && <div className="usr-notice usr-notice--red" role="alert">{errorMessage(save.error)}</div>}
    </Drawer>
  );
}
