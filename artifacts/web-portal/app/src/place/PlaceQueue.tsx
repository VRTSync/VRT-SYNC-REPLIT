import { useState } from "react";
import { Link } from "wouter";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, errorMessage } from "../api";
import { Icon } from "../shell/icons";
import { CategoryTile } from "../synchub/CategoryTile";
import { Drawer } from "../invoices/Drawer";
import { date } from "../invoices/model";
import { Section } from "../ui/Section";
import type { XY } from "../map/data";
import { PlacePicker } from "./PlacePicker";
import { NOWHERE, placed, type Place } from "./usePlaces";
import "../styles/invoices.css";

export interface ToPlace {
  id: string;
  kind: "work_order" | "invoice";
  communityId: string;
  communityName: string;
  contractor: string;
  category: string;
  title: string;
  on: string;
  /** Everything that helps find the spot. */
  spot: string | null;
  note: string | null;
  pin: XY | null;
  href: string | null;
  pdf: string | null;
}
/** Finished work and invoices nobody has put on the map yet. VRTSync staff only. */
export function PlaceQueue({ toast }: { toast: (s: string) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["to-place", "list"], placeholderData: keepPreviousData, queryFn: ({ signal }) => api<{ count: number; items: ToPlace[] }>("/api/staff/places", { signal }) });
  const items = q.data?.items ?? [];
  const chosen = items.find((i) => i.id === open);
  return (
    <div className="vrt-hub inv-page">
      <Section title="To place on the map" icon="map" tone={items.length ? "amber" : "teal"} count={q.data?.count} flush data-testid="place-queue">
        {q.isError ? (
          <div className="usr-empty">
            <div className="usr-empty-sub">{errorMessage(q.error)}</div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void q.refetch()}>Try again</button>
          </div>
        ) : !q.data ? (
          <p className="inv-foothint">Loading</p>
        ) : !items.length ? (
          <p className="inv-foothint">Everything finished so far is on the map.</p>
        ) : (
          items.map((i) => (
            <button key={i.id} type="button" className="inv-row pl-queue" onClick={() => setOpen(i.id)} data-testid={"to-place-" + i.id}>
              <CategoryTile row={i} />
              <span className="inv-main"><b>{i.title}</b><small>{[i.communityName, i.contractor, date(i.on, { month: "short", day: "numeric" })].join(" · ")}</small></span>
              <span className="btn btn-secondary btn-sm">Place it</span>
            </button>
          ))
        )}
      </Section>
      {chosen && <PlaceIt key={chosen.id} i={chosen} close={() => setOpen(null)} toast={toast} />}
    </div>
  );
}
/** Correct where one record was, from anywhere it is shown. */
export function PlaceFix({ kind, id, close, toast }: { kind: ToPlace["kind"]; id: string; close: () => void; toast: (s: string) => void }) {
  const q = useQuery({
    queryKey: ["to-place", kind, id],
    gcTime: 0,
    queryFn: ({ signal }) => api<ToPlace & { place: Place }>(`/api/staff/places/${encodeURIComponent(id)}?kind=${kind}`, { signal }),
  });
  if (q.data) return <PlaceIt i={q.data} start={q.data.place} close={close} toast={toast} />;
  return (
    <Drawer title="Where was this work?" icon={<span className="inv-ico inv-ico--band"><Icon name="map" size={20} /></span>} close={close} testId="place-drawer">
      {q.isError ? <div className="usr-notice usr-notice--red" role="alert">{errorMessage(q.error)}</div> : <p role="status">Loading</p>}
    </Drawer>
  );
}
function PlaceIt({ i, start = NOWHERE, close, toast }: { i: ToPlace; start?: Place; close: () => void; toast: (s: string) => void }) {
  const client = useQueryClient();
  const [place, setPlace] = useState<Place>(start);
  const save = useMutation({
    mutationFn: () => api<unknown>("/api/staff/places/" + encodeURIComponent(i.id), { method: "PUT", body: { kind: i.kind, ...place } }),
    onSuccess: async () => {
      close();
      toast("Added to the map");
      await Promise.all([["to-place"], ["invoices"], ["asset-work"], ["synchub", "item", i.id]].map((queryKey) => client.invalidateQueries({ queryKey })));
    },
  });
  return (
    <Drawer title={i.title} sub={`${i.communityName} · ${i.contractor}`} icon={<CategoryTile row={i} />} close={close} testId="place-drawer"
      foot={<button type="button" className="btn btn-primary" disabled={!placed(place) || save.isPending} onClick={() => save.mutate()} data-testid="place-save">{save.isPending ? "Saving" : "Save the place"}</button>}>
      {(i.spot || i.note) && (
        <div className="inv-note">
          {i.spot && <><b>What they wrote</b><p>{i.spot}</p></>}
          {i.note && <p>{i.note}</p>}
        </div>
      )}
      <div className="pl-more">
        {i.href && <Link href={i.href}><Icon name="hub" size={15} /> Open the work order</Link>}
        {i.pdf && <a href={i.pdf} target="_blank" rel="noreferrer"><Icon name="file" size={15} /> Open the invoice</a>}
      </div>
      <PlacePicker staff communityId={i.communityId} category={i.category} pin={i.pin} value={place} change={setPlace} />
      <p className="usr-helper">Not on the map yet? <a className="inv-edit" href={`/web/admin/community/${encodeURIComponent(i.communityId)}/layers`}>Add it in the map editor</a>, then come back.</p>
      {save.isError && <div className="usr-notice usr-notice--red" role="alert">{errorMessage(save.error)}</div>}
    </Drawer>
  );
}
