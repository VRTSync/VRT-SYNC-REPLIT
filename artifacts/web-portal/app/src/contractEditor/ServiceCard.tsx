import { Coverage } from "./Coverage";
import { useEffect, useRef, type Dispatch } from "react";
import { catColor, CATEGORIES, catLabel } from "../schedule/model";
import WindowRows from "./WindowRows";
import { KIND_LABEL, KINDS, lockedCount, windowsSummary, type Action, type DraftContract, type DraftService } from "./state";

interface Props {
  communityId: string;
  service: DraftService;
  index: number;
  count: number;
  open: boolean;
  hasProblem: boolean;
  focusName: boolean;
  contract: DraftContract;
  dispatch: Dispatch<Action>;
  onToggle: () => void;
  onRemove: () => void;
  onFocused: () => void;
}

export default function ServiceCard({ communityId, service: s, index, count, open, hasProblem, focusName, contract, dispatch, onToggle, onRemove, onFocused }: Props) {
  const nameRef = useRef<HTMLInputElement>(null);
  const done = lockedCount(s);
  const name = s.name.trim() || "New service";
  const bodyId = "ce-svc-body-" + s.key;

  const onFocusedRef = useRef(onFocused);
  onFocusedRef.current = onFocused;
  useEffect(() => {
    if (open && focusName && nameRef.current) { nameRef.current.focus(); onFocusedRef.current(); }
  }, [open, focusName]);

  const set = (patch: Extract<Action, { type: "service" }>["patch"]) => dispatch({ type: "service", key: s.key, patch });
  const line = [
    s.includedText.trim(),
    windowsSummary(s),
    s.kind === "counted" && s.photoRequired ? "Photo required" : "",
  ].filter(Boolean).join(" · ");

  return (
    <div className={"ce-svc" + (open ? " is-open" : "") + (hasProblem ? " is-err" : "")} id={"ce-svc-" + s.key} data-testid={"card-service-" + index}>
      <div className="ce-svc-top" onClick={onToggle}>
        <div className="ce-mv" onClick={(e) => e.stopPropagation()}>
          <button type="button" aria-label={`Move ${name} up`} disabled={index === 0} onClick={() => dispatch({ type: "move", key: s.key, dir: -1 })} data-testid={"button-move-up-" + index}>▲</button>
          <button type="button" aria-label={`Move ${name} down`} disabled={index === count - 1} onClick={() => dispatch({ type: "move", key: s.key, dir: 1 })} data-testid={"button-move-down-" + index}>▼</button>
        </div>
        <button type="button" className="ce-svc-toggle" aria-expanded={open} aria-controls={bodyId} onClick={(e) => { e.stopPropagation(); onToggle(); }} data-testid={"button-toggle-service-" + index}>
          <span className="ce-svc-title">
            <i className="sc-dot" style={{ background: catColor(s.category) }} aria-hidden="true" />
            <b data-testid={"text-service-name-" + index}>{name}</b>
            <span className={"ce-kb ce-kb--" + s.kind}>{KIND_LABEL[s.kind]}</span>
            {done > 0 && <span className="ce-kb ce-kb--lock">{done} done</span>}
            {hasProblem && <span className="ce-kb ce-kb--err">Fix</span>}
          </span>
          <small>{line}</small>
        </button>
        <span className="ce-chev" aria-hidden="true">▾</span>
      </div>
      {open && (
        <div className="ce-svc-body" id={bodyId}>
          <div className="ce-g2">
            <label className="ce-f">Service name
              <input ref={nameRef} className="form-input" value={s.name} maxLength={120} required aria-invalid={!s.name.trim()} onChange={(e) => set({ name: e.target.value })} data-testid={"input-service-name-" + index} />
            </label>
            <label className="ce-f">Category
              <select className="form-select" value={s.category} onChange={(e) => set({ category: e.target.value })} data-testid={"select-service-category-" + index}>
                {CATEGORIES.map((c) => <option key={c} value={c}>{catLabel(c)}</option>)}
                {!(CATEGORIES as readonly string[]).includes(s.category) && <option value={s.category}>{catLabel(s.category)}</option>}
              </select>
            </label>
            <label className="ce-f ce-span">Description <em>(optional)</em>
              <input className="form-input" value={s.description} maxLength={500} onChange={(e) => set({ description: e.target.value })} data-testid={"input-service-description-" + index} />
            </label>
            <label className="ce-f">Included <em>(optional)</em>
              <input className="form-input" value={s.includedText} maxLength={60} placeholder="2 visits" onChange={(e) => set({ includedText: e.target.value })} data-testid={"input-service-included-" + index} />
              <span className="ce-h">As written on the contract, e.g. "3 applications".</span>
            </label>
            <label className="ce-f">Timing note <em>(optional)</em>
              <input className="form-input" value={s.cadenceText} maxLength={160} placeholder="Weekly, May to September" onChange={(e) => set({ cadenceText: e.target.value })} data-testid={"input-service-timing-" + index} />
            </label>
          </div>
          <div className="ce-f ce-mt">Type
            <div className="ce-kinds" role="group" aria-label="Type">
              {KINDS.map((k) => {
                const blocked = done > 0 && k.id !== "counted";
                return (
                  <button key={k.id} type="button" aria-pressed={s.kind === k.id} disabled={blocked} title={blocked ? "Undo the done marks first" : undefined}
                    onClick={() => dispatch({ type: "kind", key: s.key, kind: k.id })} data-testid={`button-kind-${k.id}-${index}`}>
                    {k.label}<small>{k.hint}</small>
                  </button>
                );
              })}
            </div>
          </div>
          {s.kind === "counted" && (
            <label className="ce-check ce-mt">
              <input type="checkbox" checked={s.photoRequired} onChange={(e) => set({ photoRequired: e.target.checked })} data-testid={"checkbox-service-photo-required-" + index} />
              <span>
                <strong>Photo required to mark done</strong>
                <span className="ce-h">Account Managers must add at least one photo.</span>
              </span>
            </label>
          )}
          <Coverage communityId={communityId} index={index} selected={s.covers} set={(covers) => set({ covers })} />
          <WindowRows service={s} contract={contract} dispatch={dispatch} />
          <div className="ce-svc-foot">
            <div className="ce-foot-rm">
              <button type="button" className="ce-linkb is-red" disabled={done > 0} onClick={onRemove} data-testid={"button-remove-service-" + index}>Remove service</button>
              {done > 0 && <small>Can't remove: a window is marked done.</small>}
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onToggle} data-testid={"button-done-editing-" + index}>Done editing</button>
          </div>
        </div>
      )}
    </div>
  );
}
