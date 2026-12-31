import { useRef, useState, type ClipboardEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, errorMessage } from "../api";
import { useFocusTrap } from "../schedule/useFocusTrap";
import { Icon } from "../shell/icons";
import { find, odd, pasted, problem, PROMPT, UNITS, whole, type Row, type Unit, type Water } from "./model";
let next = 1;
const blank = (): Row => ({ id: next++, meter: "", from: "", to: "", amount: "", cost: "", source: "Typed" });
const number = (s: string) => s.replace(/[^\d.]/g, "");
/** Staff only. Lines are pasted or typed, and checked here before they are saved. */
export function AddBills({ id, name, w, close, saved }: { id: string; name: string; w: Water; close: () => void; saved: (n: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [rows, set] = useState<Row[]>([]);
  const [unit, setUnit] = useState<Unit>(w.meters[0]?.unit ?? "kgal");
  const [tried, tryIt] = useState(false);
  const [leaving, leave] = useState(false);
  const [text, write] = useState("");
  const [copied, copy] = useState<"" | "yes" | "no">("");
  const out = () => (rows.some((r) => r.meter || r.amount) && !leaving ? leave(true) : close());
  const keys = useFocusTrap(box, out, true);
  const client = useQueryClient();
  const add = (list: Omit<Row, "id">[]) => {
    set((all) => [...all.filter((r) => r.meter || r.amount || r.from), ...list.map((r) => ({ ...r, id: next++ }))]);
    write("");
  };
  const save = useMutation({
    mutationFn: () =>
      api("/api/app/water/bills", {
        method: "POST",
        body: { communityId: id, unit, bills: rows.map((r) => ({ meter: r.meter.trim(), from: r.from, to: r.to, amount: Number(r.amount), cost: r.cost === "" ? null : Number(r.cost), source: r.source })) },
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["water", id] });
      saved(rows.length);
    },
  });
  const edit = (row: number, patch: Partial<Row>) => set((all) => all.map((r) => (r.id === row ? { ...r, ...patch } : r)));
  const wrong = rows.map((r) => problem(r, w, rows));
  const bad = wrong.filter(Boolean).length;
  const fresh = new Set(rows.filter((r) => r.meter.trim() && !find(w.meters, r.meter)).map((r) => r.meter.trim().toLowerCase())).size;
  function paste(e: ClipboardEvent) {
    const list = pasted(e.clipboardData.getData("text"));
    if (!list.length) return;
    e.preventDefault();
    add(list);
  }
  return (
    <div className="usr-overlay" onClick={(e) => e.target === e.currentTarget && out()}>
      <div ref={box} role="dialog" aria-modal="true" aria-label="Add water bills" tabIndex={-1} className="usr-drawer wt-add" onKeyDown={keys} onPaste={paste} data-testid="water-add">
        <div className="usr-drawer-band">
          <div className="usr-drawer-band-main">
            <span className="inv-ico inv-ico--band"><Icon name="water" size={21} /></span>
            <div className="usr-drawer-band-copy"><h2 className="usr-drawer-title">Add water bills</h2><div className="usr-drawer-sub">{name}</div></div>
          </div>
          <button type="button" className="usr-close-btn" aria-label="Close" onClick={out} data-testid="water-add-close"><Icon name="close" size={18} /></button>
        </div>
        <div className="usr-drawer-body">
          <div className="wt-ways">
            <textarea className="usr-input wt-paste" rows={3} value={text} aria-label="Paste lines here"
              onChange={(e) => { const list = pasted(e.target.value); if (list.length && e.target.value.includes("\n")) add(list); else write(e.target.value); }}
              onBlur={() => { const list = pasted(text); if (list.length) add(list); }}
              placeholder={"Paste lines here, from a spreadsheet or an AI tool\nMeter, from, to, amount, cost"} data-testid="water-paste" />
            <div className="wt-ai">
              <span>Have the bills as PDFs or photos? Give them to any AI tool with these instructions, then paste its answer here.</span>
              <button type="button" className="btn btn-secondary btn-sm" data-testid="water-prompt"
                onClick={() => void (async () => navigator.clipboard.writeText(PROMPT))().then(() => copy("yes"), () => copy("no"))}>
                {copied === "yes" ? "Copied" : "Copy the instructions"}
              </button>
              {copied === "no" && <textarea className="usr-input" readOnly rows={5} value={PROMPT} aria-label="Instructions to copy" onFocus={(e) => e.target.select()} />}
            </div>
          </div>
          {rows.length > 0 && (
            <>
              <div className="wt-check">
                <div><h3>Check before saving</h3><span data-testid="water-check">{bad ? `${bad} ${bad === 1 ? "line needs" : "lines need"} a fix` : `${rows.length} ${rows.length === 1 ? "bill is" : "bills are"} ready`}{fresh ? `, ${fresh} new ${fresh === 1 ? "meter" : "meters"}` : ""}</span></div>
                <label>Amounts are in <select className="usr-select" value={unit} onChange={(e) => setUnit(e.target.value as Unit)} data-testid="water-unit">{Object.entries(UNITS).map(([k, u]) => <option key={k} value={k}>{u.label}</option>)}</select></label>
              </div>
              <div className="wt-rows">
                <div className="wt-row is-head" aria-hidden="true"><span>Meter</span><span>From</span><span>To</span><span>Amount</span><span>Cost</span><span /></div>
                {rows.map((r, i) => {
                  const known = find(w.meters, r.meter),
                    show = !!wrong[i] && (tried || r.source !== "Typed"),
                    high = !show && odd(r, w, unit);
                  return (
                    <div key={r.id} className={"wt-row" + (show || high ? " bad" : "")} role="group" aria-label={"Bill " + (i + 1)} data-testid="water-row">
                      <span><input className="usr-input" list="wt-meters" maxLength={60} value={r.meter} onChange={(e) => edit(r.id, { meter: e.target.value })} aria-label="Meter name or number" placeholder="Name or number" /></span>
                      <span><input className="usr-input" type="date" value={r.from} max={w.today} onChange={(e) => edit(r.id, { from: e.target.value })} aria-label="From" /></span>
                      <span><input className="usr-input" type="date" value={r.to} max={w.today} onChange={(e) => edit(r.id, { to: e.target.value })} aria-label="To" /></span>
                      <span><input className="usr-input" inputMode="decimal" value={r.amount} onChange={(e) => edit(r.id, { amount: number(e.target.value) })} aria-label="Amount" /></span>
                      <span className="wt-cost"><input className="usr-input" inputMode="decimal" value={r.cost} onChange={(e) => edit(r.id, { cost: number(e.target.value) })} aria-label="Cost in dollars" /></span>
                      <span><button type="button" className="wt-x-btn" aria-label={"Remove line " + (i + 1)} onClick={() => set(rows.filter((x) => x.id !== r.id))}><Icon name="close" size={16} /></button></span>
                      <small>{show ? wrong[i] : [
                        high && "Ten times more than this meter's busiest bill. Check the unit",
                        known ? (known.name.toLowerCase() === r.meter.trim().toLowerCase() ? "Meter " + known.number : known.name) : r.meter.trim() && "New meter",
                        Number(r.amount) > 0 && unit !== "gal" && whole(Number(r.amount) * UNITS[unit].gallons) + " gallons",
                        !wrong[i] && r.cost === "" && "No cost",
                      ].filter(Boolean).join(" · ")}</small>
                    </div>
                  );
                })}
              </div>
              <datalist id="wt-meters">{w.meters.map((m) => <option key={m.id} value={m.name}>{m.number}</option>)}</datalist>
            </>
          )}
          <button type="button" className="inv-edit" onClick={() => set([...rows, blank()])} data-testid="water-line">{rows.length ? "Add another line" : "Type one in instead"}</button>
          <p className="wt-hint">Add at least two years when you can. The graph needs last year to compare with. The cost is optional.</p>
          {save.isError && <p className="inv-bad" role="alert">{errorMessage(save.error, "The bills could not be saved.")}</p>}
        </div>
        <div className="inv-foot">
          {leaving ? (
            <><button type="button" className="btn btn-secondary" onClick={() => leave(false)}>Keep working</button><button type="button" className="btn btn-danger" onClick={close} data-testid="water-leave">Leave without saving</button></>
          ) : (
            <button type="button" className="btn btn-primary" disabled={!rows.length || save.isPending} onClick={() => { tryIt(true); if (!bad) save.mutate(); }} data-testid="water-save">{save.isPending ? "Saving" : rows.length > 1 ? `Save ${rows.length} bills` : "Save the bill"}</button>
          )}
        </div>
      </div>
    </div>
  );
}
