import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, errorMessage } from "../api";
import type { CommunityRef } from "../session";
import { Icon } from "../shell/icons";
import { CATEGORIES, CATEGORY_LABEL } from "../synchub/model";
import { PlacePicker } from "../place/PlacePicker";
import { NOWHERE, type Place } from "../place/usePlaces";
import { Drawer, PdfDrop } from "./Drawer";
import { uploadPdf, type Invoice } from "./model";

export function Add({ entry, today, properties, communityId, contractors, staff, close, notify }: {
  entry?: Invoice;
  today: string;
  properties: CommunityRef[];
  communityId: string | null;
  staff: boolean;
  /** Staff say who it is from. Account Managers always add for their own company. */
  contractors: string[];
  close: () => void;
  notify: (text: string) => void;
}) {
  const client = useQueryClient();
  const [d, setD] = useState({
    communityId: entry?.communityId ?? communityId ?? (properties.length === 1 ? properties[0].id : ""),
    contractor: entry?.contractor ?? "",
    title: entry?.title ?? "",
    invoiceDate: entry?.invoiceDate ?? today,
    category: entry?.category ?? "",
    amount: entry?.amount == null ? "" : entry.amount.toFixed(2),
    note: entry?.note ?? "",
  });
  const [file, setFile] = useState<File | null>(null);
  const [place, setPlace] = useState<Place>(entry ? { items: entry.place.items.map((x) => x.id), whole: entry.place.whole } : NOWHERE);
  const [tried, setTried] = useState(false);
  const set = (patch: Partial<typeof d>) => setD((x) => ({ ...x, ...patch }));
  const amount = d.amount.trim() ? Number(d.amount.replace(/[$,\s]/g, "")) : null;
  const wrong = {
    communityId: !d.communityId && "Pick the property.",
    pdf: !file && !entry && "Attach the PDF.",
    title: !d.title.trim() && "Say what it was for.",
    contractor: staff && !d.contractor.trim() && "Say who it is from.",
    category: !d.category && "Pick the type of work.",
    invoiceDate: (!d.invoiceDate || d.invoiceDate > today) && "Pick the date on the invoice.",
    amount: amount !== null && !(amount >= 0) && "Enter a number, or leave it empty.",
  };
  const save = useMutation({
    mutationFn: async () =>
      api<unknown>("/api/app/invoices" + (entry ? "/" + encodeURIComponent(entry.id) : ""), {
        method: entry ? "PUT" : "POST",
        body: { ...d, amount, place, pdf: file ? await uploadPdf(file) : undefined },
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["invoices"] });
      notify(entry ? "Changes saved" : "Invoice added");
      close();
    },
  });
  const bad = (key: keyof typeof wrong) => tried && wrong[key] ? <small className="inv-bad" role="alert">{wrong[key]}</small> : null;
  return (
    <Drawer title={entry ? "Edit invoice" : "Add an invoice"} sub={entry ? entry.title : "Keep a copy here with the property"}
      icon={<span className="inv-ico inv-ico--band"><Icon name="dollar" size={20} /></span>} close={close} testId="invoice-add-drawer"
      foot={
        <button type="button" className="btn btn-primary" disabled={save.isPending} data-testid="invoice-save"
          onClick={() => (Object.values(wrong).some(Boolean) ? setTried(true) : save.mutate())}>
          {save.isPending ? "Saving" : entry ? "Save changes" : "Add invoice"}
        </button>
      }>
      <PdfDrop name={file?.name ?? entry?.pdf?.name} change={setFile} label="Attach the invoice" />
      {bad("pdf")}
      {!communityId && properties.length > 1 && !entry && (
        <label className="usr-field">Property
          <select className="usr-select" value={d.communityId} onChange={(e) => { set({ communityId: e.target.value }); setPlace(NOWHERE); }} data-testid="invoice-property">
            <option value="">Pick a property</option>
            {properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          {bad("communityId")}
        </label>
      )}
      {staff && (
        <label className="usr-field">Who is it from?
          <input className="usr-input" list="invoice-contractors" maxLength={120} value={d.contractor} onChange={(e) => set({ contractor: e.target.value })} placeholder="Contractor" data-testid="invoice-from" />
          <datalist id="invoice-contractors">{contractors.map((c) => <option key={c} value={c} />)}</datalist>
          {bad("contractor")}
        </label>
      )}
      <label className="usr-field">What was it for?
        <input className="usr-input" maxLength={120} value={d.title} onChange={(e) => set({ title: e.target.value })} placeholder="December landscape maintenance" data-testid="invoice-title" />
        {bad("title")}
      </label>
      <div className="inv-two">
        <label className="usr-field">Type of work
          <select className="usr-select" value={d.category} onChange={(e) => { set({ category: e.target.value }); setPlace(NOWHERE); }} data-testid="invoice-type">
            <option value="">Pick one</option>
            {CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
          </select>
          {bad("category")}
        </label>
        <label className="usr-field">Invoice date
          <input type="date" className="usr-input" max={today} value={d.invoiceDate} onChange={(e) => set({ invoiceDate: e.target.value })} />
          {bad("invoiceDate")}
        </label>
      </div>
      <label className="usr-field">Amount (optional)
        <input className="usr-input" inputMode="decimal" value={d.amount} onChange={(e) => set({ amount: e.target.value })} placeholder="$0.00" data-testid="invoice-cost" />
        {bad("amount")}
      </label>
      {d.communityId && d.category && <PlacePicker key={d.communityId + d.category} communityId={d.communityId} category={d.category} value={place} change={setPlace} />}
      <label className="usr-field">Note (optional)
        <textarea className="usr-input" rows={3} maxLength={1000} value={d.note} onChange={(e) => set({ note: e.target.value })} />
      </label>
      {save.isError && <div className="usr-notice usr-notice--red" role="alert">{errorMessage(save.error)}</div>}
    </Drawer>
  );
}
