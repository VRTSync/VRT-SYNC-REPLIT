import { useState, type ReactNode } from "react";
import { errorMessage } from "../api";
import { initials, type CommunityRef } from "../session";
import { Icon } from "../shell/icons";
import { Drawer } from "../invoices/Drawer";
import { avatarColor, EMAIL_RE, generatePassword } from "../users/model";
import { invite, last, places, ROLE, useSave, type People, type PeopleRole, type Person } from "./model";

export const Face = ({ id, name, off }: { id: string; name: string; off?: boolean }) => (
  <span className="pp-face" style={{ background: off ? "var(--gray-400)" : avatarColor(id) }} aria-hidden="true">{initials(name)}</span>
);

/** Shown once, right after a password is made. */
function Handover({ name, email, password, again, notify }: { name: string; email: string; password: string; again?: boolean; notify: (text: string) => void }) {
  const text = invite(name, email, password, again);
  return (
    <div className="pp-give" data-testid="person-handover">
      <b>Send this to {name.trim().split(/\s+/)[0]}</b>
      <pre>{text}</pre>
      <button type="button" className="btn btn-primary" data-testid="person-copy"
        onClick={() => navigator.clipboard.writeText(text).then(() => notify("Copied"), () => notify("Couldn't copy. Select the text instead"))}>
        <Icon name="file" size={16} /> Copy message
      </button>
      <small>VRTSync doesn't send this for you yet. The password is only shown here, so copy it before you close.</small>
    </div>
  );
}

export function View({ p, data, property, close, notify }: {
  p: Person;
  data: People;
  property: string;
  close: () => void;
  notify: (text: string) => void;
}) {
  const [doing, setDoing] = useState<"" | "edit" | "off" | "on" | "password" | "swap">("");
  const [given, setGiven] = useState("");
  const [name, setName] = useState(p.name);
  const [email, setEmail] = useState(p.signIn);
  const admin = data.people.find((x) => x.communityId === p.communityId && x.role === "hoa_admin" && x.isActive);
  const said = { edit: "Changes saved", off: "Access turned off", on: "Access turned on", password: "New password ready", swap: `${p.name} is now the HOA Admin` };
  const save = useSave(() => {
    notify(said[doing || "edit"]);
    setDoing("");
  });
  const patch = (body: object) => save.mutate({ id: p.id, method: "PATCH", body });
  const ask = (body: ReactNode, yes: string, run: () => void, danger = false) => (
    <div className={"pp-ask" + (danger ? " pp-ask--red" : "")} role="alert">
      <span>{body}</span>
      {save.isError && <span className="inv-bad">{errorMessage(save.error)}</span>}
      <span className="usr-form-actions">
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setDoing(""); save.reset(); }}>Cancel</button>
        <button type="button" className={danger ? "usr-btn-danger" : "btn btn-primary btn-sm"} disabled={save.isPending} onClick={run} data-testid="person-yes">{save.isPending ? "Saving" : yes}</button>
      </span>
    </div>
  );
  const row = (key: "edit" | "password" | "swap" | "off" | "on", icon: "user" | "lock" | "users" | "close" | "check", label: string, sub: string) => (
    <button type="button" className={"inv-link" + (key === "off" ? " pp-off" : "")} onClick={() => { setGiven(""); save.reset(); setDoing(key); }} data-testid={"person-" + key}>
      <span className="inv-ico"><Icon name={icon} size={18} /></span><span><b>{label}</b><small>{sub}</small></span><i aria-hidden="true">›</i>
    </button>
  );
  const okEmail = email === p.signIn || EMAIL_RE.test(email.trim());
  return (
    <Drawer title={p.name} sub={ROLE[p.role].one + " · " + property} icon={<Face id={p.id} name={p.name} off={!p.isActive} />} close={close} testId="person-view">
      {given && <Handover name={p.name} email={p.signIn} password={given} again={!!p.lastActiveAt} notify={notify} />}
      {doing === "edit" ? (
        <form className="pp-form" onSubmit={(e) => { e.preventDefault(); if (name.trim() && okEmail) patch({ name: name.trim(), ...(email === p.signIn ? {} : { email: email.trim() }) }); }}>
          <label className="usr-field">Name<input className="usr-input" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} data-testid="person-name" /></label>
          <label className="usr-field">Email they sign in with<input className="usr-input" type="email" maxLength={200} value={email} onChange={(e) => setEmail(e.target.value)} data-testid="person-email" />
            {!okEmail && <small className="inv-bad" role="alert">Enter an email address.</small>}
          </label>
          {save.isError && <div className="usr-notice usr-notice--red" role="alert">{errorMessage(save.error)}</div>}
          <div className="usr-form-actions">
            <button type="button" className="btn btn-secondary" onClick={() => { setDoing(""); save.reset(); setName(p.name); setEmail(p.signIn); }}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={save.isPending || !name.trim() || !okEmail} data-testid="person-save">{save.isPending ? "Saving" : "Save changes"}</button>
          </div>
        </form>
      ) : (
        <>
          <dl className="inv-facts">
            <div><dt>Signs in with</dt><dd className="pp-wrap">{p.signIn}</dd></div>
            <div><dt>Last here</dt><dd>{last(p)}</dd></div>
            {p.isActive && <div><dt>Password</dt><dd>{p.waiting ? "Temporary, until they sign in" : "Their own"}</dd></div>}
          </dl>
          <div className="inv-note"><b>What a{p.role === "hoa_admin" ? "n HOA Admin" : " Board Member"} can do</b><p>{ROLE[p.role].can}</p></div>
          {p.you && <p className="pp-hint">This is you. Change your own name and password in Account settings.</p>}
          {!p.you && !p.canManage && <p className="pp-hint">Need to change the HOA Admin? Use Get help and VRTSync will do it with you.</p>}
          {p.canManage && !doing && (
            <div className="inv-links">
              {p.isActive && row("password", "lock", p.waiting ? "Make a new temporary password" : "They forgot their password", "Gives you a temporary one to send them")}
              {row("edit", "user", "Change name or email", "Fix a typo, or a new address")}
              {p.isActive && p.role === "hoa_member" && data.canAdd.includes("hoa_admin") && row("swap", "users", "Make them the HOA Admin", admin ? `${admin.name} becomes a Board Member` : "This property has none right now")}
              {p.isActive ? row("off", "close", "Turn off access", "They can't sign in. Their history stays") : row("on", "check", "Turn access back on", "They sign in the same way as before")}
            </div>
          )}
          {doing === "password" && ask(<>Make a new temporary password for <b>{p.name}</b>? The old one stops working, and they are signed out everywhere.</>, "Make a password", () => {
            const password = generatePassword();
            save.mutate({ id: p.id, method: "PATCH", body: { password } }, { onSuccess: () => setGiven(password) });
          })}
          {doing === "swap" && ask(<>Make <b>{p.name}</b> the HOA Admin{admin ? <>, and <b>{admin.name}</b> a Board Member</> : ""}? {admin ? "Both sign in again." : "They sign in again."}</>, "Make HOA Admin", () => patch({ role: "hoa_admin" }))}
          {doing === "off" && ask(<>Turn off access for <b>{p.name}</b>? They are signed out right away. You can turn it back on later.</>, "Turn off", () => patch({ isActive: false }), true)}
          {doing === "on" && ask(<>Let <b>{p.name}</b> sign in again as {p.role === "hoa_admin" ? "the HOA Admin" : "a Board Member"}?</>, "Turn on", () => patch({ isActive: true }))}
        </>
      )}
    </Drawer>
  );
}

export function Add({ data, first, communityId, properties, close, notify }: {
  data: People;
  first?: PeopleRole;
  communityId: string | null;
  properties: CommunityRef[];
  close: () => void;
  notify: (text: string) => void;
}) {
  const [d, setD] = useState({ communityId: communityId ?? (properties.length === 1 ? properties[0].id : ""), role: (first ?? (data.canAdd.length === 1 ? data.canAdd[0] : "")) as PeopleRole | "", name: "", email: "" });
  const [tried, setTried] = useState(false);
  const [password] = useState(generatePassword);
  const [done, setDone] = useState(false);
  const save = useSave(() => setDone(true));
  const set = (patch: Partial<typeof d>) => { setD((x) => ({ ...x, ...patch })); save.reset(); };
  const full = (role: PeopleRole) => !!d.communityId && data.people.filter((p) => p.communityId === d.communityId && p.role === role && p.isActive).length >= places(data, d.communityId, role);
  const wrong = {
    communityId: !d.communityId && "Pick the property.",
    role: !d.role ? "Pick what they are." : full(d.role) && (d.role === "hoa_admin" ? "This property already has an HOA Admin. Open a Board Member to hand it over." : `This property already has ${places(data, d.communityId, "hoa_member")} Board Members. Turn off access for one first, or ask VRTSync for more.`),
    name: !d.name.trim() && "Enter their name.",
    email: !EMAIL_RE.test(d.email.trim()) && "Enter their email address.",
  };
  const bad = (key: keyof typeof wrong) => ((tried || (key === "role" && !!d.role)) && wrong[key] ? <small className="inv-bad" role="alert">{wrong[key]}</small> : null);
  const email = d.email.trim().toLowerCase();
  if (done)
    return (
      <Drawer title={d.name.trim() + " can sign in"} sub={ROLE[d.role as PeopleRole].one} icon={<span className="inv-ico inv-ico--band"><Icon name="check" size={20} /></span>} close={close} testId="person-added"
        foot={<button type="button" className="btn btn-secondary" onClick={close} data-testid="person-done">Done</button>}>
        <Handover name={d.name} email={email} password={password} notify={notify} />
      </Drawer>
    );
  return (
    <Drawer title={data.canAdd.length === 1 ? "Add a Board Member" : "Add someone"} sub="They get their own sign-in" icon={<span className="inv-ico inv-ico--band"><Icon name="user" size={20} /></span>} close={close} testId="person-add-drawer"
      foot={
        <button type="button" className="btn btn-primary" disabled={save.isPending} data-testid="person-create"
          onClick={() => (Object.values(wrong).some(Boolean) ? setTried(true) : save.mutate({ method: "POST", body: { communityId: d.communityId, role: d.role, name: d.name.trim(), email, password } }))}>
          {save.isPending ? "Adding" : "Add and get their sign-in"}
        </button>
      }>
      {!communityId && properties.length > 1 && (
        <label className="usr-field">Property
          <select className="usr-select" value={d.communityId} onChange={(e) => set({ communityId: e.target.value })} data-testid="person-property">
            <option value="">Pick a property</option>
            {properties.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
          {bad("communityId")}
        </label>
      )}
      {data.canAdd.length > 1 && (
        <div className="usr-field" role="radiogroup" aria-label="What are they?">What are they?
          <div className="pp-roles">
            {data.canAdd.map((r) => (
              <button key={r} type="button" role="radio" aria-checked={d.role === r} className={d.role === r ? "is-on" : ""} onClick={() => set({ role: r })} data-testid={"person-role-" + r}><b>{ROLE[r].one}</b><small>{ROLE[r].can}</small></button>
            ))}
          </div>
        </div>
      )}
      {bad("role")}
      <label className="usr-field">Name<input className="usr-input" maxLength={120} autoComplete="off" value={d.name} onChange={(e) => set({ name: e.target.value })} data-testid="person-name" />{bad("name")}</label>
      <label className="usr-field">Email<input className="usr-input" type="email" maxLength={200} autoComplete="off" value={d.email} onChange={(e) => set({ email: e.target.value })} data-testid="person-email" />
        <small className="pp-hint">They sign in with this.</small>{bad("email")}
      </label>
      {save.isError && <div className="usr-notice usr-notice--red" role="alert">{errorMessage(save.error)}</div>}
    </Drawer>
  );
}
