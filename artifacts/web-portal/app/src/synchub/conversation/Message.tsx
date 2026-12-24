import { useState } from "react";
import { Icon } from "../../shell/icons";
import { editMessage, filePath } from "../api";
import { containsPrice } from "../priceGuard";
import { eventTime } from "../model";
import { formatMessageTime, guardNote, highlightMentions, type MessageRow } from "./messages";
export type Actions = {
  locked: boolean;
  staff: boolean;
  reply: (m: MessageRow) => void;
  remove: (m: MessageRow) => void;
  open: (m: MessageRow, n: number) => void;
  saved: (m: MessageRow) => void;
  jump: (id: string) => void;
};
export function Message({ m, a }: { m: MessageRow; a: Actions }) {
  const [original, expand] = useState(false),
    [editing, edit] = useState(false),
    [body, set] = useState(""),
    [error, warn] = useState(""),
    [busy, lock] = useState(false);
  const guard = m.crewVisible && containsPrice(body),
    canEdit = !a.locked && m.canEdit,
    canDelete = !a.locked && m.canDelete;
  async function save() {
    if (busy || guard || !body.trim()) return;
    lock(true);
    try {
      a.saved(await editMessage(m.id, body.trim()));
      edit(false);
      warn("");
    } catch (e) {
      warn((e as Error).message);
      edit(false);
    } finally {
      lock(false);
    }
  }
  if (m.deleted)
    return (
      <div className="cv-deleted">
        <i>
          Message deleted by {m.deleted.by} · {eventTime(m.deleted.at)}
        </i>
        {a.staff && m.original && (
          <>
            <button
              className="linkbtn"
              aria-expanded={original}
              data-testid={"original-" + m.id}
              onClick={() => expand(!original)}
            >
              {original ? "Hide original" : "Show original"}
            </button>
            {original && (
              <div>
                {m.original.body || "Photo"}
                {m.original.reason && <div>Reason: {m.original.reason}</div>}
              </div>
            )}
          </>
        )}
      </div>
    );
  return (
    <div className={"cv-msg" + (m.author.isYou ? " mine" : "")}>
      <span className="cv-avatar">{m.author.initials}</span>
      <div className="cv-copy">
        <div className="cv-line">
          <b>{m.author.name}</b>
          {m.author.tag && <span>{m.author.tag}</span>}
          <time dateTime={m.at}>
            {formatMessageTime(m.at)}
            {m.edited ? " · edited" : ""}
          </time>
          {m.crewVisible && (
            <em>
              <Icon name="eye" size={13} /> Crew can see this
            </em>
          )}
        </div>
        {m.replyTo &&
          (m.replyTo.deleted ? (
            <div className="cv-deleted">Replying to a message that was deleted</div>
          ) : (
            <button className="cv-quote" data-testid={"quote-" + m.id} onClick={() => a.jump(m.replyTo!.id)}>
              {m.replyTo.authorName}: {m.replyTo.excerpt || "Photo"}
            </button>
          ))}
        {editing && canEdit ? (
          <>
            <textarea
              autoFocus
              aria-label="Edit message"
              data-testid="edit-body"
              maxLength={4000}
              value={body}
              disabled={busy}
              onChange={(e) => set(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  edit(false);
                }
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void save();
                }
              }}
            />
            {guard && (
              <div role="alert" className="cv-error">
                {guardNote}
              </div>
            )}
            <button
              className="btn btn-primary"
              data-testid="save-edit"
              disabled={busy || guard || !body.trim()}
              onClick={save}
            >
              Save
            </button>{" "}
            <button className="btn" data-testid="cancel-edit" disabled={busy} onClick={() => edit(false)}>
              Cancel
            </button>
          </>
        ) : (
          <div className="cv-text">
            {highlightMentions(m.body || "", m.mentions).map((s, n) => (n % 2 ? <mark key={n}>{s}</mark> : s))}
          </div>
        )}
        {error && (
          <div className="cv-error" role="alert">
            {error}
          </div>
        )}
        <div className="cv-files">
          {m.photos.map((f, n) => (
            <button key={f.fileId} data-testid={"message-photo-" + m.id + "-" + n} onClick={() => a.open(m, n)}>
              <img src={filePath(f.fileId)} alt={"Photo " + (n + 1) + " from " + m.author.name} />
            </button>
          ))}
        </div>
        {!editing && (m.canReply || canEdit || canDelete) && (
          <div className="cv-actions">
            {m.canReply && (
              <button data-testid={"reply-" + m.id} onClick={() => a.reply(m)}>
                Reply
              </button>
            )}
            {canEdit && (
              <button
                data-testid={"edit-" + m.id}
                onClick={() => {
                  warn("");
                  set(m.body || "");
                  edit(true);
                }}
              >
                Edit
              </button>
            )}
            {canDelete && (
              <button data-testid={"delete-" + m.id} onClick={() => a.remove(m)}>
                Delete
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
