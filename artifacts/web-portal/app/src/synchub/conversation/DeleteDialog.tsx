import { useRef, useState } from "react";
import { useFocusTrap } from "../../schedule/useFocusTrap";
import { deleteMessage } from "../api";
import type { MessageRow } from "./messages";
export function DeleteDialog({
  message,
  name,
  close,
  saved,
}: {
  message: MessageRow;
  name: string;
  close: () => void;
  saved: (m: MessageRow) => void;
}) {
  const ref = useRef<HTMLDivElement>(null),
    [reason, set] = useState(""),
    [busy, lock] = useState(false),
    [error, warn] = useState("");
  const trap = useFocusTrap(ref, () => {
    if (!busy) close();
  });
  async function remove() {
    lock(true);
    try {
      saved(await deleteMessage(message.id, reason.trim() || undefined));
      close();
    } catch (e) {
      warn((e as Error).message);
      lock(false);
    }
  }
  return (
    <div className="aw-bg">
      <div
        className="aw"
        role="dialog"
        aria-modal="true"
        aria-label="Delete this message?"
        tabIndex={-1}
        ref={ref}
        onKeyDown={trap}
      >
        <header>
          <h2>Delete this message?</h2>
        </header>
        <div className="aw-body">
          {error && (
            <div role="alert" className="danger">
              {error}
            </div>
          )}
          <blockquote className="cv-quote">{message.body || `${message.photos.length} photos`}</blockquote>
          <p>
            Everyone in this lane will see “Message deleted by {name}” in its place. VRTSync staff can still read
            the original.
          </p>
          <label>
            Why? (optional, only staff see it)
            <textarea
              disabled={busy}
              data-testid="delete-reason"
              maxLength={300}
              value={reason}
              onChange={(e) => set(e.target.value)}
            />
          </label>
        </div>
        <footer>
          <small />
          <button
            data-autofocus
            data-testid="delete-cancel"
            className="btn btn-secondary"
            disabled={busy}
            onClick={close}
          >
            Cancel
          </button>
          <button data-testid="delete-confirm" className="btn btn-primary red" disabled={busy} onClick={remove}>
            {busy ? "Deleting…" : "Delete message"}
          </button>
        </footer>
      </div>
    </div>
  );
}
