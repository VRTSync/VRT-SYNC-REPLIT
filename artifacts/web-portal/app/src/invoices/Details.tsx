import { useState } from "react";
import { Link } from "wouter";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, errorMessage } from "../api";
import { Icon } from "../shell/icons";
import { CategoryTile } from "../synchub/CategoryTile";
import { Drawer } from "./Drawer";
import { date, money, type Invoice } from "./model";

export function Details({ i, canPlace, close, edit, place, notify }: { i: Invoice; canPlace: boolean; place: () => void; close: () => void; edit: () => void; notify: (text: string) => void }) {
  const client = useQueryClient();
  const [asking, setAsking] = useState(false);
  const remove = useMutation({
    mutationFn: () => api<unknown>("/api/app/invoices/" + encodeURIComponent(i.id), { method: "DELETE" }),
    onSuccess: async () => {
      close();
      notify("Invoice removed");
      await client.invalidateQueries({ queryKey: ["invoices"] });
    },
  });
  const facts: [string, string | null | undefined][] = [
    ["From", i.contractor],
    ["Property", i.communityName],
    ["Where", i.place.whole ? "Whole property" : i.place.items.map((x) => x.name).join(", ") || (i.placing ? "VRTSync is adding this to the map" : null)],
    ["Date", date(i.invoiceDate, { month: "short", day: "numeric", year: "numeric" })],
    ["Amount", i.amount == null ? null : money(i.amount)],
  ];
  return (
    <Drawer title={i.title} sub={i.contractor} icon={<CategoryTile row={i} />} close={close} testId="invoice-details">
      {i.pdf ? (
        <a className="inv-link inv-link--main" href={i.pdf.href} target="_blank" rel="noreferrer" data-testid="invoice-pdf">
          <span className="inv-ico"><Icon name="file" size={18} /></span>
          <span><b>Open the invoice</b><small>{i.pdf.name}</small></span><i aria-hidden="true">›</i>
        </a>
      ) : (
        <p className="usr-muted-p">No PDF was saved with this one.</p>
      )}
      <dl className="inv-facts">
        {facts.map(([name, value]) => value && <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
      </dl>
      {i.note && <div className="inv-note"><b>Note</b><p>{i.note}</p></div>}
      {(i.work || i.place.items.length > 0) && (
        <div className="inv-links">
          {i.work && <Link className="inv-link" href={i.work.href} data-testid="invoice-work">
            <span className="inv-ico"><Icon name="hub" size={18} /></span>
            <span><b>See the work it was for</b><small>{i.work.label}, with photos and messages</small></span><i aria-hidden="true">›</i>
          </Link>}
          {i.place.items.slice(0, 3).map((x) => (
            <Link key={x.id} className="inv-link" href={"/map?item=" + encodeURIComponent(x.id)} data-testid="invoice-map">
              <span className="inv-ico"><Icon name="map" size={18} /></span>
              <span><b>{x.name}</b><small>See it on the map, with everything done there</small></span><i aria-hidden="true">›</i>
            </Link>
          ))}
        </div>
      )}
      {(i.canEdit || canPlace) && !asking && (
        <div className="inv-more">
          {i.canEdit && <button type="button" className="inv-edit" onClick={edit} data-testid="invoice-edit">Edit</button>}
          {canPlace && i.work && <button type="button" className="inv-edit" onClick={place} data-testid="invoice-place">{i.placing ? "Put it on the map" : "Change where it was"}</button>}
          {i.canEdit && <button type="button" className="inv-edit" onClick={() => setAsking(true)} data-testid="invoice-remove">Remove</button>}
        </div>
      )}
      {asking && (
        <div className="usr-notice usr-notice--amber" role="alert">
          <span>Remove this invoice from VRTSync? Nobody will see it here anymore.</span>
          <div className="usr-form-actions">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAsking(false)}>Keep it</button>
            <button type="button" className="usr-btn-danger" disabled={remove.isPending} onClick={() => remove.mutate()} data-testid="invoice-remove-yes">Remove</button>
          </div>
        </div>
      )}
      {remove.isError && <div className="usr-notice usr-notice--red" role="alert">{errorMessage(remove.error)}</div>}
    </Drawer>
  );
}
