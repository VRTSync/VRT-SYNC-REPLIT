import type { ScheduleContract, ScheduleService } from "./api";
import { actionable, catColor, doneCount, fmt, isCounted, money, stateChip } from "./model";

interface Props {
  contract: ScheduleContract;
  services: ScheduleService[];
  onOpen: (serviceId: string) => void;
  onMark: (serviceId: string, windowId: string | null) => void;
}

export default function SheetView({ contract, services, onOpen, onMark }: Props) {
  const onRequest = contract.services.filter((s) => s.kind === "on_request");
  const showPhotoTag = contract.canComplete || contract.canEdit;
  return (
    <div data-testid="view-sheet">
      <div className="sc-card sc-sheet-card">
        <table className="sc-sheet">
          <thead><tr><th>Service</th><th>Included</th><th>When</th><th>Completed</th></tr></thead>
          <tbody>
            {services.length === 0 && <tr><td colSpan={4} className="sc-empty-line">No services match this filter.</td></tr>}
            {services.map((s) => {
              const canMark = contract.canComplete && s.windows.some(actionable);
              return (
                <tr key={s.id} data-testid={"row-sheet-" + s.id}>
                  <td data-label="Service">
                    <button type="button" className="sc-svc-cell" onClick={() => onOpen(s.id)} data-testid={"button-sheet-service-" + s.id}>
                      <span className="sc-dot" style={{ background: catColor(s.category) }} />
                      <span>
                        <strong>
                          {s.name}
                          {showPhotoTag && s.photoRequired && <span className="sc-tag-photo" data-testid={"tag-photo-required-" + s.id}>Photo required</span>}
                        </strong>
                        {s.description && <small>{s.description}</small>}
                      </span>
                    </button>
                  </td>
                  <td data-label="Included">{s.includedText ?? ""}</td>
                  <td data-label="When">
                    {s.kind === "on_request" ? <span className="sc-muted">On request</span>
                      : s.windows.length === 0 ? <span>{s.cadenceText ?? ""}</span>
                      : s.windows.map((w) => (
                        <div className="sc-when" key={w.id}>
                          <span>{fmt(w.startDate, true)} to {fmt(w.endDate, true)}</span>
                          <span className={"sc-chip sc-chip--" + w.state} data-testid={"chip-state-" + w.id}>{stateChip(w)}</span>
                        </div>
                      ))}
                  </td>
                  <td data-label="Completed">
                    {isCounted(s) ? <span data-testid={"text-done-" + s.id}>{doneCount(s)} of {s.windows.length}</span> : <span className="sc-muted">Not logged</span>}
                    {canMark && (
                      <div><button type="button" className="btn btn-primary btn-sm sc-mt" onClick={() => onMark(s.id, null)} data-testid={"button-mark-done-" + s.id}>Mark done</button></div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {contract.rates && (
        <div className="sc-rates" data-testid="block-rates">
          {onRequest.length > 0 && <p><strong>On request (priced when ordered):</strong> {onRequest.map((s) => s.name).join(", ")}</p>}
          <p><strong>Rates in your agreement:</strong></p>
          {contract.rates.length === 0 ? <p className="sc-muted">No rates listed.</p> : (
            <ul>
              {contract.rates.map((r, i) => (
                <li key={i} data-testid={"text-rate-" + i}>{r.label} · {money(r.amountCents)} {r.unit}{r.note ? ", " + r.note : ""}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
