import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, errorMessage } from "../api";
import { listPhotos, newPending, photosKey, scheduleKey, undoCompletion, uploadPhotos, type Completion, type PendingPhoto, type RetryStore, type ScheduleContract, type ScheduleService, type ScheduleWindow } from "./api";
import { actionable, catLabel, fmt, isBand, stateChip } from "./model";
import { useFocusTrap } from "./useFocusTrap";

interface Props {
  communityId: string;
  contract: ScheduleContract;
  service: ScheduleService;
  readOnly: boolean;
  /** True while MarkDoneDialog is open on top: stay mounted but inert. */
  hidden: boolean;
  retryStore: RetryStore;
  onClose: () => void;
  onMark: (windowId: string) => void;
  notify: (text: string) => void;
}

export default function ServiceDrawer({ communityId, contract, service, readOnly, hidden, retryStore, onClose, onMark, notify }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const onKeyDown = useFocusTrap(ref, onClose, !hidden);
  useEffect(() => {
    overlay.current?.toggleAttribute("inert", hidden);
    // When the dialog closes and its opener vanished (window now done), keep focus in the drawer.
    if (!hidden && ref.current && !ref.current.contains(document.activeElement)) ref.current.focus();
  }, [hidden]);
  const band = isBand(service);
  const sub = [service.description, catLabel(service.category), service.includedText].filter(Boolean).join(" · ");
  const showPhotoTag = contract.canComplete || contract.canEdit;
  return (
    <div className="sc-overlay" ref={overlay} aria-hidden={hidden || undefined} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} data-testid="drawer-backdrop">
      <aside className="sc-drawer" role="dialog" aria-modal="true" aria-labelledby="sc-drawer-title" ref={ref} onKeyDown={onKeyDown} tabIndex={-1} data-testid="drawer-service">
        <header className="sc-drawer-head">
          <div>
            <h2 id="sc-drawer-title">
              {service.name}
              {showPhotoTag && service.photoRequired && <span className="sc-tag-photo" data-testid="tag-drawer-photo-required">Photo required</span>}
            </h2>
            {sub && <p className="sc-muted">{sub}</p>}
          </div>
          <button type="button" className="sc-x sc-x--lg" aria-label="Close" onClick={onClose} data-testid="button-close-drawer-service">×</button>
        </header>
        <div className="sc-drawer-body">
          {band && <p className="sc-note">Repeating service: shown as in season. Individual visits are not logged.</p>}
          {service.kind === "on_request" && <p className="sc-note">On request. No windows are scheduled.</p>}
          {!band && service.kind !== "on_request" && service.windows.length === 0 && <p className="sc-muted">{service.cadenceText ?? "No windows."}</p>}
          {service.windows.map((w) => (
            <WindowBlock key={w.id + (w.completion?.id ?? "")} w={w} title={band ? "Season" : service.windows.length === 1 ? "Window" : "Window " + w.seq}
              communityId={communityId} contract={contract} retryStore={retryStore} onMark={onMark} notify={notify} />
          ))}
          {readOnly && <p className="sc-muted sc-mt">Read-only access.</p>}
        </div>
      </aside>
    </div>
  );
}

function WindowBlock({ w, title, communityId, contract, retryStore, onMark, notify }: {
  w: ScheduleWindow; title: string; communityId: string; contract: ScheduleContract; retryStore: RetryStore;
  onMark: (windowId: string) => void; notify: (text: string) => void;
}) {
  const c = w.completion;
  return (
    <section className="sc-wblock" data-testid={"block-window-" + w.id}>
      <div className="sc-wblock-head">
        <strong>{title}</strong>
        <span className={"sc-chip sc-chip--" + w.state}>{stateChip(w)}</span>
      </div>
      <p className="sc-muted">{fmt(w.startDate, true)} to {fmt(w.endDate, true)}</p>
      {w.state === "done" && c && <DoneDetail c={c} communityId={communityId} canAdd={contract.canComplete} retryStore={retryStore} notify={notify} />}
      {actionable(w) && contract.canComplete && (
        <button type="button" className="btn btn-primary btn-sm sc-mt" onClick={() => onMark(w.id)} data-testid={"button-drawer-mark-" + w.id}>Mark done</button>
      )}
    </section>
  );
}

function DoneDetail({ c, communityId, canAdd, retryStore, notify }: { c: Completion; communityId: string; canAdd: boolean; retryStore: RetryStore; notify: (t: string) => void }) {
  const qc = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const photos = useQuery({
    queryKey: photosKey(c.id),
    queryFn: ({ signal }) => listPhotos(c.id, signal),
    enabled: c.photoCount > 0,
  });
  const undo = useMutation({
    mutationFn: (v: { completionId: string; communityId: string }) => undoCompletion(v.completionId),
    onSuccess: (_w, v) => {
      retryStore.delete(v.completionId);
      void qc.invalidateQueries({ queryKey: scheduleKey(v.communityId) });
      void qc.invalidateQueries({ queryKey: photosKey(v.completionId) });
      notify("Done mark undone.");
    },
    onError: (err, v) => {
      notify(errorMessage(err, "Could not undo the done mark."));
      if (err instanceof ApiError && (err.status === 403 || err.status === 404 || err.status === 409)) {
        void qc.invalidateQueries({ queryKey: scheduleKey(v.communityId) });
        void qc.invalidateQueries({ queryKey: photosKey(v.completionId) });
      }
    },
  });
  const list = photos.data ?? [];
  return (
    <div className="sc-done">
      <p>Marked done {fmt(c.completedOn, true)} by {c.completedBy?.name ?? "Unknown"}</p>
      {c.note && <p className="sc-quote" data-testid={"text-note-" + c.id}>{c.note}</p>}
      {c.photoCount > 0 && (
        <div className="sc-thumbs">
          {photos.isLoading && <span className="sc-muted">Loading photos…</span>}
          {photos.isError && <span className="sc-error">Photos could not load. <button type="button" className="sc-link" onClick={() => void photos.refetch()}>Retry</button></span>}
          {list.slice(0, 10).map((p) => (
            <a key={p.id} href={p.url} target="_blank" rel="noopener noreferrer" data-testid={"link-photo-" + p.id}>
              <img src={p.url} alt="Completion photo" width={64} height={48} loading="lazy" />
            </a>
          ))}
        </div>
      )}
      {confirm ? (
        <div className="sc-confirm" role="group" aria-label="Confirm undo">
          <p>Undo the done mark? The service goes back to its window.</p>
          {undo.isError && <p className="sc-error">{errorMessage(undo.error)}</p>}
          <div className="sc-actions sc-actions--left">
            <button type="button" className="btn btn-primary btn-sm" disabled={undo.isPending} onClick={() => undo.mutate({ completionId: c.id, communityId })} data-testid={"button-confirm-undo-" + c.id}>{undo.isPending ? "Undoing…" : "Undo"}</button>
            <button type="button" className="btn btn-secondary btn-sm" disabled={undo.isPending} onClick={() => { setConfirm(false); undo.reset(); }} data-autofocus data-testid={"button-keep-" + c.id}>Keep</button>
          </div>
        </div>
      ) : (
        <>
          {c.canUndo && <div className="sc-text-actions"><button type="button" className="sc-link" onClick={() => setConfirm(true)} data-testid={"button-undo-" + c.id}>Undo</button></div>}
          {canAdd && c.photoCount < 10 && <AddPhotos completionId={c.id} room={10 - c.photoCount} communityId={communityId} retryStore={retryStore} notify={notify} />}
        </>
      )}
    </div>
  );
}

function AddPhotos({ completionId, room, communityId, retryStore, notify }: {
  completionId: string; room: number; communityId: string; retryStore: RetryStore; notify: (t: string) => void;
}) {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  // Start from photos that failed earlier on this completion (same File and idempotency key).
  const [items, setItems] = useState<PendingPhoto[]>(() => retryStore.get(completionId) ?? []);
  const [failedKeys, setFailedKeys] = useState<Set<string>>(() => new Set((retryStore.get(completionId) ?? []).map((p) => p.key)));
  const [open, setOpen] = useState(items.length > 0);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [gone, setGone] = useState<string | null>(null);

  const sync = (next: PendingPhoto[]) => {
    setItems(next);
    const keep = next.filter((p) => failedKeys.has(p.key));
    if (keep.length) retryStore.set(completionId, keep); else retryStore.delete(completionId);
  };
  const add = (list: FileList | null) => {
    const files = Array.from(list ?? []);
    if (!files.length) return;
    const space = room - items.length;
    if (files.length > space) {
      setError(`A done mark holds at most 10 photos. ${room} more can be added; ${Math.max(0, space)} slot(s) are left in this list, so ${files.length - Math.max(0, space)} file(s) were not added.`);
    } else setError(null);
    if (space > 0) sync([...items, ...newPending(files.slice(0, space))]);
  };
  const run = async () => {
    if (!items.length || busy) return;
    if (items.length > room) { setError(`Only ${room} more photo(s) fit. Remove ${items.length - room} file(s).`); return; }
    setError(null);
    const batch = items;
    const cid = communityId, compId = completionId;
    const outcome = await uploadPhotos(compId, batch, (i, n) => setBusy(`Uploading photo ${i} of ${n}…`));
    setBusy(null);
    void qc.invalidateQueries({ queryKey: scheduleKey(cid) });
    void qc.invalidateQueries({ queryKey: photosKey(compId) });
    if (outcome.terminal) {
      retryStore.delete(compId);
      setItems([]);
      setGone(outcome.terminal.status === 409
        ? outcome.terminal.message || "This done mark was undone; photos can't be added."
        : outcome.terminal.status === 404 ? "This done mark is no longer available." : outcome.terminal.message);
      notify(`Photos could not be attached: ${outcome.terminal.message}`);
      return;
    }
    const bad = outcome.failed.map((f) => f.item);
    const keys = new Set(bad.map((p) => p.key));
    setFailedKeys(keys);
    setItems(bad);
    if (bad.length) retryStore.set(compId, bad); else retryStore.delete(compId);
    const ok = batch.length - bad.length;
    if (bad.length) {
      const message = `${ok} photo(s) added. ${bad.length} did not upload (${outcome.failed[0].message}). Use Retry to try again.`;
      setError(message);
      notify(message);
    }
    else { setOpen(false); notify(`${ok} photo(s) added.`); }
  };

  if (gone) return <p className="sc-error" role="alert" data-testid={"text-photos-gone-" + completionId}>{gone}</p>;
  if (!open) {
    return <div className="sc-text-actions"><button type="button" className="sc-link" onClick={() => setOpen(true)} data-testid={"button-add-photos-" + completionId}>Add photos</button></div>;
  }
  const retrying = items.length > 0 && items.every((p) => failedKeys.has(p.key));
  return (
    <div className="sc-addphotos" data-testid={"panel-add-photos-" + completionId}>
      <p className="sc-muted">Up to {room} more photo(s) can be added.</p>
      <button type="button" className="btn btn-secondary btn-sm" disabled={!!busy || items.length >= room} onClick={() => input.current?.click()} data-testid={"button-choose-photos-" + completionId}>Choose photos</button>
      <input ref={input} type="file" accept="image/*" multiple hidden tabIndex={-1} onChange={(e) => { add(e.target.files); e.target.value = ""; }} data-testid={"input-add-photos-" + completionId} />
      {items.length > 0 && (
        <ul className="sc-files">
          {items.map((p) => (
            <li key={p.key}>
              <span>{p.file.name}{failedKeys.has(p.key) ? " (not uploaded)" : ""}</span>
              <button type="button" className="sc-x" aria-label={"Remove " + p.file.name} disabled={!!busy} onClick={() => sync(items.filter((x) => x.key !== p.key))}>×</button>
            </li>
          ))}
        </ul>
      )}
      {busy && <p className="sc-muted" role="status">{busy}</p>}
      {error && <p className="sc-error" role="alert">{error}</p>}
      <div className="sc-actions sc-actions--left">
        <button type="button" className="btn btn-primary btn-sm" disabled={!!busy || !items.length} onClick={() => void run()} data-testid={"button-upload-photos-" + completionId}>{busy ? "Uploading…" : retrying ? "Retry" : "Upload"}</button>
        <button type="button" className="btn btn-secondary btn-sm" disabled={!!busy} onClick={() => { setOpen(false); setError(null); }} data-testid={"button-close-add-photos-" + completionId}>Close</button>
      </div>
    </div>
  );
}
