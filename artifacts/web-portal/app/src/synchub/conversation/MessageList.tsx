import { useLayoutEffect, useRef } from "react";
import { Message, type Actions } from "./Message";
import { StepLine } from "./StepLine";
import { LocalPhoto } from "./Composer";
import type { Entry, Pending } from "./messages";
type Props = {
  entries: Entry[];
  pending: Pending[];
  actions: Omit<Actions, "jump">;
  label: string;
  who: string;
  earlier?: () => Promise<boolean>;
  loading: boolean;
  toast: (s: string) => void;
  retry: (p: Pending) => void;
  discard: (p: Pending) => void;
};
export function MessageList({
  entries,
  pending,
  actions,
  label,
  who,
  earlier,
  loading,
  toast,
  retry,
  discard,
}: Props) {
  const list = useRef<HTMLDivElement>(null),
    bottom = useRef(true),
    anchor = useRef<{ node: Element; top: number } | null>(null),
    nodes = useRef(new Map<string, HTMLDivElement>());
  useLayoutEffect(() => {
    const el = list.current!;
    const prev = anchor.current;
    if (prev && loading) return;
    if (prev && prev.node.isConnected) {
      el.scrollTop += prev.node.getBoundingClientRect().top - prev.top;
      anchor.current = null;
      bottom.current = false;
    } else if (bottom.current) el.scrollTop = el.scrollHeight;
  }, [entries, pending, loading]);
  async function more() {
    if (!earlier) return false;
    const node = list.current?.querySelector("[data-entry]");
    if (node) anchor.current = { node, top: node.getBoundingClientRect().top };
    const result = await earlier();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    anchor.current = null;
    return result;
  }
  async function jump(id: string) {
    for (let n = 0; n <= 5; n++) {
      if (!list.current) return;
      const node = nodes.current.get(id);
      if (node) {
        node.scrollIntoView({ block: "center" });
        node.classList.add("cv-flash");
        setTimeout(() => node.classList.remove("cv-flash"), 1500);
        return;
      }
      if (n === 5 || !(await more())) break;
    }
    toast("That message is further back");
  }
  return (
    <div
      data-testid="message-list"
      className="cv-list"
      ref={list}
      onScroll={(e) => {
        const el = e.currentTarget;
        bottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
      }}
    >
      {earlier && (
        <button
          className="linkbtn cv-earlier"
          disabled={loading}
          data-testid="earlier"
          onClick={() => void more()}
        >
          {loading ? "Loading…" : "Show earlier messages"}
        </button>
      )}
      {!entries.length && !pending.length && (
        <div className="cv-empty">
          <b>No messages in {label} yet.</b>
          <div>{who}</div>
        </div>
      )}
      {entries.map((m, n) =>
        m.kind === "step" ? (
          <div data-entry key={m.at + m.text + (entries.length - n)}>
            <StepLine text={m.text} />
          </div>
        ) : (
          <div
            data-entry
            key={m.id}
            data-testid={"message-" + m.id}
            ref={(el) => {
              if (el) nodes.current.set(m.id, el);
              else nodes.current.delete(m.id);
            }}
          >
            <Message m={m} a={{ ...actions, jump }} />
          </div>
        ),
      )}
      {pending.map((p) => (
        <div key={p.clientKey} className="cv-pending" data-testid="pending-message">
          <div className="cv-text">{p.body}</div>
          <div className="cv-files">
            {p.photos.map((x) => (
              <LocalPhoto key={x.key} file={x.file} />
            ))}
          </div>
          {p.failed ? (
            <div className="cv-error">
              Not sent.{" "}
              <button data-testid={"retry-" + p.clientKey} onClick={() => retry(p)}>
                Try again
              </button>{" "}
              ·{" "}
              <button data-testid={"discard-" + p.clientKey} onClick={() => discard(p)}>
                Delete
              </button>
            </div>
          ) : (
            "Sending…"
          )}
        </div>
      ))}
    </div>
  );
}
