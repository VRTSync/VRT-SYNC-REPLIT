import { useEffect, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { roleLabel } from "@workspace/roles";
import { useMutation } from "@tanstack/react-query";
import { api, errorMessage } from "../api";
import { useCommunity } from "../community";
import { useMe, type CommunityRef } from "../session";
import { Icon } from "../shell/icons";
import { PageBand } from "../ui/PageBand";
import { Section } from "../ui/Section";
import { Add, Face, View } from "../people/Panel";
import { last, places, ROLE, usePeople, type PeopleRole, type Person } from "../people/model";
import "../styles/invoices.css";
import "../styles/people.css";

/** Users for Property Managers and HOA Admins. VRTSync Staff have their own page. */
export default function PeoplePage() {
  const role = useMe().data?.user.role ?? "";
  const allowed = role === "property_manager" || role === "hoa_admin";
  const { ready, activeId, active, communities, error, retry, setActive } = useCommunity();
  const [, go] = useLocation();
  const wanted = new URLSearchParams(useSearch()).get("community");
  useEffect(() => {
    if (!ready || !wanted) return;
    if (communities.some((c) => c.id === wanted)) setActive(wanted);
    go("/users", { replace: true });
  }, [ready, wanted]);
  const q = usePeople(allowed && ready && !wanted, activeId);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState<{ role?: PeopleRole; at?: string } | null>(null);
  const [toast, setToast] = useState("");
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 3500);
    return () => clearTimeout(timer);
  }, [toast]);
  const more = useMutation({
    mutationFn: (communityId: string) =>
      api("/api/support", { method: "POST", body: { communityId, subject: "More Board Member places", message: `Please add a Board Member place for ${communities.find((c) => c.id === communityId)?.name}. Every place is used.`, page: "Users /app/users" } }),
  });
  useEffect(() => {
    setOpen(null);
    setAdding(null);
  }, [activeId]);

  if (!allowed)
    return (
      <Section title="Users" icon="lock" tone="navy">
        <p className="usr-muted-p">Managing users is not part of your account.</p>
      </Section>
    );
  const data = q.data, failed = error ?? q.error;
  const picked = data?.people.find((p) => p.id === open);
  const nameOf = (id: string) => communities.find((c) => c.id === id)?.name ?? "";
  const person = (p: Person) => (
    <button key={p.id} type="button" className={"pp-row" + (p.isActive ? "" : " is-off")} onClick={() => setOpen(p.id)} data-testid={"person-" + p.id}>
      <Face id={p.id} name={p.name} off={!p.isActive} />
      <span><b>{p.name}{p.you && <em>You</em>}</b><small>{p.signIn}</small></span>
      <span className={"pp-when" + (p.isActive && !p.lastActiveAt ? " is-new" : "")}>{last(p)}</span>
      <i aria-hidden="true">›</i>
    </button>
  );
  const property = (c: CommunityRef) => {
    const here = data!.people.filter((p) => p.communityId === c.id), on = here.filter((p) => p.isActive), off = here.filter((p) => !p.isActive);
    const others = data!.others.filter((o) => o.communityId === c.id);
    const group = (r: PeopleRole) => {
      const list = on.filter((p) => p.role === r), max = places(data!, c.id, r);
      return (
        <div className="pp-group" key={r} data-testid={`people-${r}-${c.id}`}>
          <h3>{ROLE[r].group}{r === "hoa_member" && <span>{list.length} of {max}</span>}</h3>
          {list.map(person)}
          {list.length < max && data!.canAdd.includes(r) ? (
            <button type="button" className="pp-row pp-open" onClick={() => setAdding({ role: r, at: c.id })} data-testid={`people-open-${r}-${c.id}`}>
              <span className="pp-plus"><Icon name="plus" size={18} /></span><span><b>Add {r === "hoa_admin" ? "the HOA Admin" : list.length ? "another Board Member" : "a Board Member"}</b></span>
            </button>
          ) : !list.length ? (
            <p className="pp-none">Nobody yet</p>
          ) : r === "hoa_member" && list.length >= max && (
            <p className="pp-none pp-more" data-testid={"people-full-" + c.id}>
              {more.isSuccess && more.variables === c.id ? "Sent. The answer will be in Get help." : (
                <>Every place is used. <button type="button" className="inv-edit" disabled={more.isPending} onClick={() => more.mutate(c.id)} data-testid={"people-more-" + c.id}>Need more? Ask VRTSync</button></>
              )}
              {more.isError && more.variables === c.id && <small className="inv-bad" role="alert">{errorMessage(more.error)}</small>}
            </p>
          )}
        </div>
      );
    };
    return (
      <Section key={c.id} title={activeId ? "People on this property" : c.name} icon="users" tone="teal" count={on.length} flush>
        {group("hoa_admin")}
        {group("hoa_member")}
        {others.length > 0 && (
          <div className="pp-group" data-testid={"people-others-" + c.id}>
            <h3>Also has access</h3>
            <p className="pp-none">VRTSync sets these up. Use Get help to change one.</p>
            {others.map((o) => (
              <div key={o.id} className="pp-row pp-row--still"><Face id={o.id} name={o.name} /><span><b>{o.name}</b><small>{[roleLabel(o.role), o.company].filter(Boolean).join(" · ")}</small></span></div>
            ))}
          </div>
        )}
        {off.length > 0 && (
          <details className="pp-group" data-testid={"people-off-" + c.id}><summary>Access turned off <span>{off.length}</span></summary>{off.map(person)}</details>
        )}
      </Section>
    );
  };
  return (
    <div className="usr-page inv-page pp-page" data-testid="page-people">
      <PageBand icon="users" kicker={active?.name ?? "All properties"} title="Users" sub="Who can sign in and see this property"
        actions={data && <button type="button" className="btn btn-primary" onClick={() => setAdding({})} data-testid="person-add"><Icon name="plus" size={16} /> {data.canAdd.length === 1 ? "Add Board Member" : "Add someone"}</button>} />
      {failed && !data ? (
        <Section title="Users" icon="alert" tone="red">
          <p className="usr-muted-p">{errorMessage(failed, "The list could not load.")}</p>
          <button type="button" className="btn btn-primary btn-sm usr-mt-sm" onClick={() => (error ? retry() : void q.refetch())} data-testid="people-retry">Try again</button>
        </Section>
      ) : !data ? (
        <Section title="Users" icon="users" tone="teal" flush>
          <div className="usr-skeleton-list" aria-busy="true" aria-label="Loading people">
            {[1, 2, 3].map((n) => (
              <div key={n} className="usr-skeleton-row"><div className="usr-skel-circle" /><div className="usr-skel-lines"><div className="usr-skel-bar usr-skel-bar--w40" /><div className="usr-skel-bar usr-skel-bar--w25" /></div></div>
            ))}
          </div>
        </Section>
      ) : (
        (active ? [active] : communities).map(property)
      )}
      {adding && data && <Add data={data} first={adding.role} communityId={adding.at ?? activeId} properties={communities} close={() => setAdding(null)} notify={setToast} />}
      {picked && data && <View key={picked.id} p={picked} data={data} property={nameOf(picked.communityId)} close={() => setOpen(null)} notify={setToast} />}
      {toast && <div className="usr-toast" role="status">{toast}</div>}
    </div>
  );
}
