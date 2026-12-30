import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { roleLabel } from "@workspace/roles";
import { api, errorMessage } from "../api";
import { initials, isHoa, isStaff, ME_KEY, useMe, type Me } from "../session";
import { Icon } from "../shell/icons";
import { canAsk, useParam } from "../support/common";
import { PageBand } from "../ui/PageBand";
import { Section } from "../ui/Section";
import { checkPasswordClient } from "../users/model";
import "../styles/account.css";

const PHOTOS = ["image/jpeg", "image/png", "image/webp"];
type Alerts = { hubMessages: boolean; hubReminders: boolean };

export default function AccountPage() {
  const me = useMe().data;
  const [toast, setToast] = useState("");
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 3500);
    return () => clearTimeout(timer);
  }, [toast]);
  if (!me) return null;
  return (
    <div className="usr-page ac-page" data-testid="page-account">
      <PageBand icon="user" kicker={roleLabel(me.user.role)} title="Account settings" sub="Your name, password and alerts" />
      <div className="ac-grid">
        <You me={me} say={setToast} />
        <Password signIn={me.user.username} say={setToast} />
        <PhoneAlerts role={me.user.role} say={setToast} />
        <Access me={me} />
      </div>
      {toast && <div className="usr-toast" role="status">{toast}</div>}
    </div>
  );
}

function You({ me, say }: { me: Me; say: (text: string) => void }) {
  const client = useQueryClient(), { user } = me;
  const pick = useRef<HTMLInputElement>(null), help = useParam("help");
  const now = user.displayName ?? "";
  const [name, setName] = useState(now);
  useEffect(() => setName(now), [now]);
  const save = useMutation({
    mutationFn: async (change: { displayName: string } | { file: File } | { avatarUrl: null }) => {
      if (!("file" in change)) return api("/api/auth/me", { method: "PATCH", body: change });
      if (!PHOTOS.includes(change.file.type)) throw new Error("Choose a JPG, PNG or WebP photo.");
      if (change.file.size > 5 * 1024 * 1024) throw new Error("Photos can be up to 5 MB.");
      const { uploadURL } = await api<{ uploadURL: string }>("/api/objects/upload", { method: "POST" });
      const put = await fetch(uploadURL, { method: "PUT", body: change.file, headers: { "Content-Type": change.file.type } });
      if (!put.ok) throw new Error("The photo did not upload. Try again.");
      return api("/api/auth/me", { method: "PATCH", body: { avatarUrl: uploadURL } });
    },
    onSuccess: async (_, change) => {
      await client.invalidateQueries({ queryKey: ME_KEY });
      say("displayName" in change ? "Name saved" : "file" in change ? "Photo saved" : "Photo removed");
    },
  });
  return (
    <Section title="You" icon="user" tone="teal" data-testid="account-you">
      <div className="ac-photo">
        <span className="ac-face" aria-hidden="true">{user.avatarUrl ? <img src={user.avatarUrl} alt="" /> : initials(now || user.username)}</span>
        <span className="usr-form-actions">
          <button type="button" className="btn btn-secondary btn-sm" disabled={save.isPending} onClick={() => pick.current?.click()} data-testid="account-photo">{user.avatarUrl ? "Change photo" : "Add a photo"}</button>
          {user.avatarUrl && <button type="button" className="btn btn-secondary btn-sm" disabled={save.isPending} onClick={() => save.mutate({ avatarUrl: null })} data-testid="account-photo-remove">Remove</button>}
        </span>
        <input ref={pick} type="file" hidden accept={PHOTOS.join()} data-testid="account-photo-file" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) save.mutate({ file }); }} />
      </div>
      <form className="ac-form" onSubmit={(e) => { e.preventDefault(); if (name.trim() && name.trim() !== now) save.mutate({ displayName: name.trim() }); }}>
        <label className="usr-field">Name
          <input className="usr-input" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" data-testid="account-name" />
          <small className="ac-hint">What everyone sees on work orders and messages.</small>
        </label>
        <div className="usr-field">Signs in with
          <span className="ac-fixed">{user.username}</span>
          <small className="ac-hint">
            {isStaff(user.role) ? "Change it on the Users page." : isHoa(user.role) ? (user.role === "hoa_admin" ? "Your Property Manager or VRTSync can change this." : "Your HOA Admin or Property Manager can change this.") : (
              <>VRTSync can change this. {canAsk(user.role) && <button type="button" className="ac-text" onClick={() => help.set("ask")}>Get help</button>}</>
            )}
          </small>
        </div>
        {save.isError && <div className="usr-notice usr-notice--red" role="alert">{errorMessage(save.error)}</div>}
        <button type="submit" className="btn btn-primary ac-go" disabled={save.isPending || !name.trim() || name.trim() === now} data-testid="account-save">{save.isPending ? "Saving" : "Save name"}</button>
      </form>
    </Section>
  );
}

function Password({ signIn, say }: { signIn: string; say: (text: string) => void }) {
  const blank = { now: "", next: "" };
  const [d, setD] = useState(blank);
  const [show, setShow] = useState(false);
  const ok = checkPasswordClient(d.next, signIn);
  const save = useMutation({
    mutationFn: () => api("/api/auth/me", { method: "PATCH", body: { currentPassword: d.now, newPassword: d.next } }),
    onSuccess: () => {
      setD(blank);
      setShow(false);
      say("Password changed");
    },
  });
  const set = (patch: Partial<typeof d>) => { setD((x) => ({ ...x, ...patch })); save.reset(); };
  const rule = (good: boolean, text: string) => <li className={d.next && good ? "is-ok" : ""}><Icon name="tick" size={14} /> {text}</li>;
  return (
    <Section title="Password" icon="lock" tone="navy" data-testid="account-password">
      <form className="ac-form" onSubmit={(e) => { e.preventDefault(); if (d.now && ok.lengthOk && ok.notEmailOk) save.mutate(); }}>
        <input type="text" name="username" autoComplete="username" value={signIn} readOnly hidden />
        <label className="usr-field">Password you use now
          <input className="usr-input" type={show ? "text" : "password"} autoComplete="current-password" value={d.now} onChange={(e) => set({ now: e.target.value })} data-testid="account-pw-now" />
        </label>
        <label className="usr-field">New password
          <input className="usr-input" type={show ? "text" : "password"} autoComplete="new-password" maxLength={200} value={d.next} onChange={(e) => set({ next: e.target.value })} data-testid="account-pw-new" />
        </label>
        <ul className="ac-rules">{rule(ok.lengthOk, "At least 12 characters")}{rule(ok.notEmailOk, "Not the same as your sign-in")}</ul>
        <label className="ac-show"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} data-testid="account-pw-show" /> Show what I type</label>
        {save.isError && <div className="usr-notice usr-notice--red" role="alert">{errorMessage(save.error)}</div>}
        <button type="submit" className="btn btn-primary ac-go" disabled={save.isPending || !d.now || !ok.lengthOk || !ok.notEmailOk} data-testid="account-pw-save">{save.isPending ? "Saving" : "Change password"}</button>
        <small className="ac-hint">You stay signed in here. Every other device is signed out.</small>
      </form>
    </Section>
  );
}

function PhoneAlerts({ role, say }: { role: string; say: (text: string) => void }) {
  const client = useQueryClient(), key = ["alerts"];
  const choices: { id: keyof Alerts; label: string; about: string }[] = [
    ...(["property_manager", "hoa_admin", "hoa_member", "contractor_manager"].includes(role) ? [{ id: "hubMessages" as const, label: "New messages", about: role === "hoa_member" ? "When someone writes to the board." : "When someone writes on a work order. If they mention you by name, you always get it." }] : []),
    ...(["property_manager", "hoa_admin", "contractor_manager"].includes(role) ? [{ id: "hubReminders" as const, label: "Morning reminder", about: "Once a day around 8:00, when work is late or waiting on you." }] : []),
  ];
  const q = useQuery({ queryKey: key, enabled: choices.length > 0, queryFn: ({ signal }) => api<Alerts>("/api/notification-preferences", { signal }) });
  const save = useMutation({
    mutationFn: (change: Partial<Alerts>) => api<Alerts>("/api/notification-preferences", { method: "PATCH", body: change }),
    onSuccess: (saved, change) => {
      client.setQueryData(key, saved);
      say(Object.values(change)[0] ? "Turned on" : "Turned off");
    },
  });
  const always = ({
    contractor: ["New jobs and instructions", "When you are put on a job, or your office sends instructions."],
    hoa_member: ["When someone mentions you", "Messages that use your name always come through."],
    contractor_manager: ["New items that need you", "Like a new work order, an approved price or a job sent back."],
    property_manager: ["New items that need you", "Like a new work order, a price to approve or a new date."],
    hoa_admin: ["New items that need you", "Like a price to approve, a new date or a work order sent back."],
  } as Record<string, [string, string]>)[role];
  return (
    <Section title="Phone alerts" icon="bell" tone="amber" data-testid="account-alerts">
      <p className="ac-lead">{always ? "What VRTSync sends to your phone. The bell always keeps everything." : "The bell shows support requests and anything that needs VRTSync."}</p>
      {always && (
        <div className="ac-switches">
          <div className="hf-switch" data-testid="account-always">
            <div><b>{always[0]}</b>{always[1]}</div>
            <span className="ac-always"><Icon name="lock" size={12} /> Always on</span>
          </div>
        </div>
      )}
      {choices.length > 0 && (q.isError && !q.data ? (
        <><p className="usr-muted-p">Your choices could not load.</p><button type="button" className="btn btn-secondary btn-sm usr-mt-sm" onClick={() => void q.refetch()} data-testid="account-alerts-retry">Try again</button></>
      ) : (
        <div className="ac-switches ac-choices">
          {choices.map((c) => {
            const on = save.isPending && c.id in save.variables ? !!save.variables[c.id] : (q.data?.[c.id] ?? true);
            return (
              <div key={c.id} className="hf-switch">
                <div><b>{c.label}</b>{c.about}</div>
                <button type="button" role="switch" aria-label={c.label} aria-checked={on} disabled={!q.data || save.isPending} onClick={() => save.mutate({ [c.id]: !on })} data-testid={"account-" + c.id} />
              </div>
            );
          })}
        </div>
      ))}
      {save.isError && <div className="usr-notice usr-notice--red usr-mt-sm" role="alert">{errorMessage(save.error)}</div>}
    </Section>
  );
}

function Access({ me }: { me: Me }) {
  const { user, communities } = me, staff = isStaff(user.role);
  const names = communities.map((c) => c.name).sort((a, b) => a.localeCompare(b));
  return (
    <Section title="Your access" icon="building" tone="gray" data-testid="account-access">
      <dl className="ac-facts">
        <div><dt>Role</dt><dd>{roleLabel(user.role)}</dd></div>
        {user.companyName && <div><dt>Company</dt><dd>{user.companyName}</dd></div>}
        <div><dt>{staff || names.length !== 1 ? "Properties" : "Property"}</dt><dd>{staff ? "All of them" : names.length > 3 ? <details><summary>{names.length} properties</summary>{names.map((n) => <span key={n}>{n}</span>)}</details> : names.length ? names.map((n) => <span key={n}>{n}</span>) : "None yet"}</dd></div>
        {user.createdAt && <div><dt>Since</dt><dd>{new Date(user.createdAt).toLocaleDateString("en-US", { month: "long", year: "numeric" })}</dd></div>}
      </dl>
    </Section>
  );
}
