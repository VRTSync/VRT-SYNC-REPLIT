import { useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError, errorMessage } from "../api";
import { completeWindow, newPending, photosKey, scheduleKey, uploadToStorage, type PendingPhoto, type ScheduleService } from "./api";
import { actionable, fmt } from "./model";
import { useFocusTrap } from "./useFocusTrap";

interface Props {
  communityId: string;
  service: ScheduleService;
  /** Latest contract.canComplete; a refresh that withdraws permission disables submit. */
  canComplete: boolean;
  windowId: string | null;
  today: string;
  onClose: () => void;
  notify: (text: string) => void;
}

const MAX_PHOTOS = 6;

export default function MarkDoneDialog({ communityId, service, canComplete, windowId, today, onClose, notify }: Props) {
  const qc = useQueryClient();
  const options = service.windows.filter(actionable);
  const [selected, setSelected] = useState(() => options.find((w) => w.id === windowId)?.id ?? options[0]?.id ?? "");
  // Derived from the latest options: if the chosen window disappears on refresh, fall back safely.
  const win = options.find((w) => w.id === selected) ?? options[0] ?? null;
  const [date, setDate] = useState(today);
  const [note, setNote] = useState("");
  const [photos, setPhotos] = useState<PendingPhoto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const close = onClose;
  const onKeyDown = useFocusTrap(ref, close);
  // Capture identity at open so async work never targets a different community/service.
  const identity = useRef({ communityId, serviceName: service.name });

  const missingPhoto = service.photoRequired && photos.length === 0;

  const addFiles = (list: FileList | null) => {
    if (!list) return;
    const room = MAX_PHOTOS - photos.length;
    const files = Array.from(list);
    if (files.length > room) setError("Up to 6 photos here. Add more from the service after saving.");
    else setError(null);
    setPhotos((p) => [...p, ...newPending(files.slice(0, Math.max(0, room)))]);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!win || saving || !canComplete || missingPhoto) return;
    setSaving(true); setError(null); setProgress(null);
    const { communityId: cid, serviceName } = identity.current;
    const invalidate = () => qc.invalidateQueries({ queryKey: scheduleKey(cid) });

    const uploaded: { uploadURL: string; idempotencyKey: string }[] = [];
    try {
      for (let i = 0; i < photos.length; i++) {
        setProgress(`Uploading photo ${i + 1} of ${photos.length}…`);
        const uploadURL = await uploadToStorage(photos[i].file);
        uploaded.push({ uploadURL, idempotencyKey: photos[i].key });
      }
    } catch {
      setProgress(null);
      setError("A photo didn't upload. Nothing was saved. Try again.");
      setSaving(false);
      return;
    }
    setProgress(null);

    let result;
    try {
      result = await completeWindow(win.id, {
        completedOn: date,
        note: note.trim() ? note.trim() : null,
        ...(uploaded.length ? { photos: uploaded } : {}),
      });
    } catch (err) {
      setError(errorMessage(err, "Could not mark done."));
      if (err instanceof ApiError && (err.status === 403 || err.status === 404)) void invalidate();
      setSaving(false);
      return;
    }
    if (result.kind === "conflict") {
      void invalidate();
      void qc.invalidateQueries({ queryKey: photosKey(result.completion.id) });
      onClose();
      notify(`Already marked done by ${result.completion.completedBy?.name ?? "someone"} on ${fmt(result.completion.completedOn, true)}.`);
      return;
    }
    const completionId = result.completion.id;
    const chosen = date;
    void invalidate();
    void qc.invalidateQueries({ queryKey: photosKey(completionId) });
    onClose();
    notify(`${serviceName} marked done ${fmt(chosen)}.`);
  };

  return (
    <div className="sc-overlay sc-overlay--dialog" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="sc-dialog" role="dialog" aria-modal="true" aria-labelledby="sc-dlg-title" ref={ref} onKeyDown={onKeyDown} tabIndex={-1} data-testid="dialog-mark-done">
        <form onSubmit={submit}>
          <h2 id="sc-dlg-title">Mark done: {service.name}</h2>
          <p className="sc-muted">The service moves from its window to the day you pick.</p>
          {options.length > 1 && (
            <label className="sc-field">
              <span>Window</span>
              <select className="form-select" value={win?.id ?? ""} onChange={(e) => setSelected(e.target.value)} disabled={saving} data-testid="select-window">
                {options.map((w) => (
                  <option key={w.id} value={w.id}>Window {w.seq}: {fmt(w.startDate, true)} to {fmt(w.endDate, true)}{w.state === "overdue" ? " (overdue)" : ""}</option>
                ))}
              </select>
            </label>
          )}
          {!canComplete && <p className="sc-error" data-testid="text-no-permission">You can no longer mark this service done.</p>}
          {options.length === 0 && <p className="sc-error">This service has no open window right now.</p>}
          <label className="sc-field">
            <span>Date done</span>
            <input type="date" className="form-input" required value={date} max={today} min={win?.startDate} onChange={(e) => setDate(e.target.value)} disabled={saving} data-autofocus data-testid="input-date-done" />
          </label>
          <label className="sc-field">
            <span>Note (optional)</span>
            <textarea className="form-textarea" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} disabled={saving} data-testid="input-note" />
            {note.length > 900 && <small className="sc-counter">{note.length} / 1000</small>}
          </label>
          <div className="sc-field">
            <span>{service.photoRequired ? "Photos (at least 1 required)" : "Photos (optional)"}</span>
            <input type="file" accept="image/*" multiple disabled={saving || photos.length >= MAX_PHOTOS}
              onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} data-testid="input-photos" aria-label="Photos" />
            <small className="sc-muted">Up to 6 photos here. Add more from the service after saving.</small>
            {photos.length > 0 && (
              <ul className="sc-files">
                {photos.map((p) => (
                  <li key={p.key}>
                    <span>{p.file.name}</span>
                    <button type="button" className="sc-x" aria-label={"Remove " + p.file.name} disabled={saving} onClick={() => { setPhotos((all) => all.filter((x) => x.key !== p.key)); setError(null); }}>×</button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {progress && <p className="sc-muted" role="status">{progress}</p>}
          {error && <p className="sc-error" role="alert" data-testid="text-dialog-error">{error}</p>}
          <div className="sc-actions">
            <button type="button" className="btn btn-secondary" onClick={close} disabled={saving} data-testid="button-cancel">Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving || !win || !canComplete || missingPhoto} data-testid="button-submit-mark-done">
              {saving ? "Saving…" : missingPhoto ? "Add a photo to continue" : "Mark done"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
