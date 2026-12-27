import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { newPending, type PendingPhoto } from "../../schedule/api";
import { lanePeople } from "../api";
import { containsPrice } from "../priceGuard";
import { useMe } from "../../session";
import { clearDraft, draftKey, readDraft, saveDraft } from "../drafts";
import { guardNote, highlightMentions, type Draft, type Person, type Quote, type Lane } from "./messages";
import { MentionPicker } from "./MentionPicker";
export function LocalPhoto({ file }: { file: File }) {
  const [url, set] = useState("");
  useLayoutEffect(() => {
    const src = URL.createObjectURL(file);
    set(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);
  return <img alt={file.name} src={url || undefined} />;
}
export function Composer({
  id,
  lane,
  staff,
  tag,
  reply,
  cancel,
  send,
}: {
  id: string;
  lane: Lane;
  staff: boolean;
  tag: boolean;
  reply: Quote | null;
  cancel: () => void;
  send: (d: Draft) => void;
}) {
  const store = draftKey(useMe().data?.user.id, "message", id, lane.key);
  const [kept] = useState(() => readDraft<{ body: string; picked: Person[] }>(store));
  const caret = useRef<number | null>(null);
  const input = useRef<HTMLTextAreaElement>(null),
    [key, setKey] = useState(() => crypto.randomUUID()),
    [body, setBody] = useState(() => kept?.body ?? ""),
    [photos, attach] = useState<PendingPhoto[]>([]),
    [crew, toggle] = useState(false),
    [error, warn] = useState(""),
    [picked, record] = useState<Person[]>(() => kept?.picked ?? []),
    [pos, track] = useState(-1),
    [index, select] = useState(0);
  const text = (value: string) => {
    setBody(value);
    if (!value.trim()) clearDraft(store);
  };
  useEffect(() => {
    if (body.trim()) saveDraft(store, { body, picked });
  }, [body, picked, store]);
  const prefix = body.slice(0, pos);
  const mention =
    pos < 0 ||
    picked.some(
      (p) =>
        prefix.includes("@" + p.name + " ") && prefix.lastIndexOf("@" + p.name + " ") === prefix.lastIndexOf("@"),
    )
      ? null
      : prefix.match(/(?:^|\s)@([^@\n]{0,70})$/u);
  const people = useQuery({
    queryKey: ["synchub", "people", id, lane.key],
    queryFn: ({ signal }) => lanePeople(id, lane.key, signal),
    enabled: !!mention,
    retry: false,
  });
  const matches = (people.data || []).filter((p) =>
    p.name.toLowerCase().includes(mention?.[1]?.toLowerCase() || ""),
  );
  const visible = tag && crew,
    blocked = visible && containsPrice(body),
    disabled = blocked || (!body.trim() && !photos.length);
  useLayoutEffect(() => {
    if (reply) input.current?.focus();
  }, [reply]);
  useLayoutEffect(() => {
    const el = input.current!;
    if (caret.current !== null) {
      el.focus();
      el.setSelectionRange(caret.current, caret.current);
      caret.current = null;
    }
    el.style.height = "auto";
    el.style.height = el.scrollHeight + 2 + "px";
  }, [body]);
  function choose(p: Person) {
    if (!mention) return;
    const start = pos - mention[1].length - 1,
      word = "@" + p.name + " ";
    text(body.slice(0, start) + word + body.slice(pos));
    record((old) => [...old.filter((x) => x.userId !== p.userId), p]);
    track(-1);
    caret.current = start + word.length;
  }
  function submit() {
    if (disabled) return;
    const names = highlightMentions(body, picked).filter((_, n) => n % 2);
    send({
      lane: lane.key,
      body: body.trim(),
      photos,
      crewVisible: visible,
      mentions: picked.filter((p) => names.includes("@" + p.name)),
      clientKey: key,
      replyTo: reply,
    });
    text("");
    attach([]);
    track(-1);
    record([]);
    toggle(false);
    warn("");
    setKey(crypto.randomUUID());
    cancel();
    input.current?.focus();
  }
  return (
    <div className="cv-compose">
      {staff && <small>Posting as VRTSync Support.</small>}
      {reply && (
        <div className="cv-quote">
          Replying to {reply.authorName}: {reply.excerpt}
          <button data-testid="cancel-reply" aria-label="Cancel reply" onClick={cancel}>
            ×
          </button>
        </div>
      )}
      {visible && <div className="cv-instructions">The crew will see this message under Instructions</div>}
      {(blocked || error) && (
        <div className="cv-error" role="alert">
          {blocked ? guardNote : error}
        </div>
      )}
      <div className="cv-files">
        {photos.map((p, n) => (
          <span key={p.key}>
            <LocalPhoto file={p.file} />
            <button
              aria-label={"Remove " + p.file.name}
              data-testid={"remove-attachment-" + n}
              onClick={() => {
                attach(photos.filter((x) => x.key !== p.key));
                warn("");
              }}
            >
              ×
            </button>
          </span>
        ))}
      </div>
      <div className="cv-box">
        {mention && (
          <MentionPicker
            people={matches}
            index={index}
            choose={choose}
            loading={people.isPending}
            retry={people.isError ? () => void people.refetch() : undefined}
          />
        )}
        <textarea
          rows={1}
          maxLength={4000}
          data-testid="message-input"
          ref={input}
          aria-label={"Write to " + lane.label}
          placeholder={"Write to " + lane.label + "…"}
          value={body}
          onChange={(e) => {
            text(e.target.value);
            track(e.target.selectionStart);
            select(0);
          }}
          onClick={(e) => track(e.currentTarget.selectionStart)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (mention && e.key === "Escape") {
              e.stopPropagation();
              track(-1);
              return;
            }
            if (mention && matches.length && ["ArrowDown", "ArrowUp"].includes(e.key)) {
              e.preventDefault();
              select((index + (e.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length);
              return;
            }
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              if (mention && matches[index]) choose(matches[index]);
              else submit();
            }
          }}
        />
      </div>
      <div className="cv-tools">
        <label className="cv-camera" title="Attach photos">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M3 7h4l2-3h6l2 3h4v13H3z" />
            <circle cx="12" cy="13" r="4" />
          </svg>
          <input
            type="file"
            multiple
            accept="image/*"
            aria-label="Attach photos"
            data-testid="message-photos"
            onChange={(e) => {
              const files = Array.from(e.target.files || []);
              e.target.value = "";
              if (files.some((f) => !f.type.startsWith("image/")) || files.length + photos.length > 10) {
                warn("Choose up to 10 images.");
                return;
              }
              warn("");
              attach([...photos, ...newPending(files)]);
            }}
          />
        </label>
        {tag && (
          <button data-testid="tag-crew" aria-pressed={crew} onClick={() => toggle(!crew)}>
            Tag crew
          </button>
        )}
        <small>Enter to send · Shift+Enter for a new line</small>
        <button className="btn btn-primary" data-testid="message-send" disabled={disabled} onClick={submit}>
          Send
        </button>
      </div>
    </div>
  );
}
