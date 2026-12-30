import type { Dispatch } from "react";
import { fmt } from "../schedule/model";
import { isLocked, MAX_WINDOWS, windowError, type Action, type DraftContract, type DraftService } from "./state";

export default function WindowRows({ service, contract, dispatch }: { service: DraftService; contract: DraftContract; dispatch: Dispatch<Action> }) {
  if (service.kind === "on_request") return null;
  const counted = service.kind === "counted";
  const max = counted ? MAX_WINDOWS : 1;
  return (
    <div className="ce-wins" data-testid={"windows-" + service.key}>
      <div className="ce-lbl">{counted ? "Windows (one per visit)" : "Season (optional)"}</div>
      {service.windows.map((w, i) => {
        const label = counted ? "Visit " + (i + 1) : "Season";
        const err = windowError(contract, w);
        if (isLocked(w)) {
          return (
            <div key={w.key} className={"ce-wlock" + (err ? " is-bad" : "")} data-testid={`row-window-locked-${service.key}-${i}`}>
              <span className="ce-n">{label}</span>
              <div>
                {fmt(w.startDate, true)} to {fmt(w.endDate, true)}
                <small>Done {w.completion ? fmt(w.completion.completedOn, true) : ""} by {w.completion?.completedBy?.name ?? "someone"}. Undo it on the Schedule to change this window.</small>
                {err && <span className="ce-werr ce-werr--inline" role="alert">{err}</span>}
              </div>
            </div>
          );
        }
        const errId = `ce-werr-${w.key}`;
        return (
          <div key={w.key} className={"ce-wrow" + (err ? " is-bad" : "")} data-testid={`row-window-${service.key}-${i}`}>
            <span className="ce-n">{label}</span>
            <input type="date" className="form-input" aria-label={`${label} start`} value={w.startDate} aria-invalid={!!err} aria-describedby={err ? errId : undefined}
              onChange={(e) => dispatch({ type: "window", key: service.key, wkey: w.key, patch: { startDate: e.target.value } })} data-testid={`input-window-start-${service.key}-${i}`} />
            <input type="date" className="form-input" aria-label={`${label} end`} value={w.endDate} aria-invalid={!!err} aria-describedby={err ? errId : undefined}
              onChange={(e) => dispatch({ type: "window", key: service.key, wkey: w.key, patch: { endDate: e.target.value } })} data-testid={`input-window-end-${service.key}-${i}`} />
            <button type="button" className="ce-rm" aria-label={`Remove ${label.toLowerCase()}`} onClick={() => dispatch({ type: "removeWindow", key: service.key, wkey: w.key })} data-testid={`button-remove-window-${service.key}-${i}`}>×</button>
            {err && <div className="ce-werr" id={errId} data-testid={`error-window-${service.key}-${i}`}>{err}</div>}
          </div>
        );
      })}
      {service.windows.length < max && (
        <button type="button" className="ce-linkb" onClick={() => dispatch({ type: "addWindow", key: service.key })} data-testid={"button-add-window-" + service.key}>
          + Add {counted ? "window" : "season dates"}
        </button>
      )}
      {!counted && <div className="ce-hint">Shown on the Schedule as an "in season" band. Individual visits are not logged.</div>}
    </div>
  );
}
