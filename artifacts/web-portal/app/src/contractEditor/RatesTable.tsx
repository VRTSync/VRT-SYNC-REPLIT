import { Fragment, type Dispatch } from "react";
import { rateError, type Action, type DraftRate } from "./state";

export default function RatesTable({ rates, dispatch }: { rates: DraftRate[]; dispatch: Dispatch<Action> }) {
  const set = (key: string, patch: Partial<Omit<DraftRate, "key">>) => dispatch({ type: "rate", key, patch });
  return (
    <section className="ce-card" aria-labelledby="ce-rates-h" data-testid="card-rates">
      <h2 id="ce-rates-h">Rates</h2>
      <p className="ce-sub">Amounts are entered in dollars.</p>
      {rates.length === 0 ? <p className="ce-empty-line">No rates yet.</p> : (
        <table className="ce-rt">
          <thead><tr><th className="ce-c-item">Item</th><th className="ce-c-amt">Amount</th><th className="ce-c-unit">Unit</th><th>Note</th><th><span className="ce-sr">Remove</span></th></tr></thead>
          <tbody>
            {rates.map((r, i) => {
              const err = rateError(r);
              return (
                <Fragment key={r.key}><tr className={err ? "is-bad" : ""} data-testid={"row-rate-" + i}>
                  <td className="ce-c-item"><input className="form-input" value={r.label} maxLength={120} aria-label={`Rate ${i + 1} item`} placeholder="Item" onChange={(e) => set(r.key, { label: e.target.value })} data-testid={"input-rate-label-" + i} /></td>
                  <td className="ce-amt"><span aria-hidden="true">$</span><input className="form-input" value={r.amount} inputMode="decimal" aria-label={`Rate ${i + 1} amount in dollars`} placeholder="0.00"
                    onChange={(e) => set(r.key, { amount: e.target.value })}
                    onBlur={() => { const n = Number(r.amount); if (r.amount.trim() && /^\d*\.?\d{0,2}$/.test(r.amount.trim()) && Number.isFinite(n)) set(r.key, { amount: n.toFixed(2) }); }}
                    data-testid={"input-rate-amount-" + i} /></td>
                  <td className="ce-c-unit"><input className="form-input" value={r.unit} maxLength={40} aria-label={`Rate ${i + 1} unit`} placeholder="per hour" onChange={(e) => set(r.key, { unit: e.target.value })} data-testid={"input-rate-unit-" + i} /></td>
                  <td className="ce-c-note"><input className="form-input" value={r.note} maxLength={200} aria-label={`Rate ${i + 1} note`} placeholder="Note" onChange={(e) => set(r.key, { note: e.target.value })} data-testid={"input-rate-note-" + i} /></td>
                  <td className="ce-c-rm"><button type="button" className="ce-rm" aria-label={`Remove rate ${i + 1}`} onClick={() => dispatch({ type: "removeRate", key: r.key })} data-testid={"button-remove-rate-" + i}>×</button></td>
                </tr>
                {err && <tr className="ce-rerr-row"><td className="ce-rerr" colSpan={5} data-testid={"error-rate-" + i}>{err}</td></tr>}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      )}
      <button type="button" className="ce-linkb" onClick={() => dispatch({ type: "addRate" })} data-testid="button-add-rate">+ Add rate</button>
    </section>
  );
}
