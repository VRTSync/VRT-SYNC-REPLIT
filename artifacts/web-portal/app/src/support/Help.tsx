import { useState, useEffect, useRef } from "react";
import { Link, useLocation } from "wouter";
import { isHoa, type Me } from "../session";
import { useCommunity } from "../community";
import { plusActionsFor } from "../nav";
import { errorMessage } from "../api";
import {
  Panel,
  Failed,
  Conversation,
  myPath,
  useParam,
  useSend,
  useSupport,
  type MySupport,
  type CustomerThread,
} from "./common";
const labels = {
  new: "Sent",
  working: "Being worked on",
  waiting: "Answered",
  solved: "Solved",
};
function WriteBack({ ticket }: { ticket: CustomerThread }) {
  const [body, write] = useState(""),
    send = useSend(),
    seen = useSend(),
    path = myPath + "/" + encodeURIComponent(ticket.id);
  const last = useRef(0);
  useEffect(() => {
    if (ticket.unseen && last.current !== ticket.messages.length) {
      last.current = ticket.messages.length;
      seen.mutate({ path: path + "/seen", method: "PUT" });
    }
  }, [ticket.unseen, ticket.messages.length, path, seen.mutate]);
  return (
    <>
      <Conversation messages={ticket.messages} />
      {seen.error && <p role="alert">Couldn’t mark as seen.</p>}
      <label>
        Write back
        <textarea
          data-testid="help-response"
          value={body}
          disabled={send.isPending}
          maxLength={4000}
          onChange={(e) => write(e.target.value)}
        />
      </label>
      <button
        className="btn btn-primary"
        data-testid="help-back"
        disabled={!body.trim() || send.isPending}
        onClick={() =>
          send.mutate(
            { path: path + "/messages", body: { body } },
            { onSuccess: () => write("") },
          )
        }
      >
        Send message
      </button>
      {send.error && <p role="alert">{errorMessage(send.error)}</p>}
    </>
  );
}
export function Help({ me }: { me: Me }) {
  const { value, set } = useParam("help"),
    [path] = useLocation(),
    c = useCommunity();
  const query = useSupport<MySupport>(myPath + "/mine", value !== null);
  const [sent, confirm] = useState(false);
  const send = useSend();
  if (value === null) return null;
  const page = path.startsWith("/schedule")
    ? "Schedule"
    : path.startsWith("/synchub")
      ? "SyncHub"
      : path === "/"
        ? "Dashboard"
        : "VRTSync";
  const list = query.data?.requests ?? [],
    ticket = list.find((t) => t.id === value);
  const role = me.user.role;
  const close = () => {
    set(null, true);
    confirm(false);
    send.reset();
  };
  return (
    <Panel title="Get help" close={close}>
      {sent && (
        <p className="sp-message sp-answer" role="status">
          Sent. We'll answer here, and you'll see it in your alerts.
        </p>
      )}
      {value === "ask" ? (
        <form
          className="sp-stack"
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            send.mutate(
              {
                path: myPath,
                body: {
                  subject: form.get("subject"),
                  message: form.get("message"),
                  communityId: form.get("property") || null,
                  page: (page + " " + window.location.pathname).slice(0, 200),
                },
              },
              {
                onSuccess: ({ id }) => {
                  confirm(true);
                  set(id, true);
                },
              },
            );
          }}
        >
          <h3>Ask</h3>
          <label>
            What do you need help with?
            <input
              name="subject"
              required
              maxLength={120}
              data-testid="help-subject"
            />
          </label>
          <label>
            Tell us more
            <textarea
              name="message"
              required
              maxLength={4000}
              data-testid="help-message"
            />
          </label>
          {!isHoa(role) && c.ready && c.communities.length > 0 && (
            <label>
              Property
              <select
                name="property"
                defaultValue={
                  c.activeId ??
                  (c.communities.length === 1 ? c.communities[0].id : "")
                }
                data-testid="help-property"
              >
                <option value="">Not about one property</option>
                {c.communities.map((x) => (
                  <option value={x.id} key={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <small>Sent from: {page}</small>
          {plusActionsFor(role).some((x) => x.tone === "service") && (
            <p>
              Something wrong at the property?{" "}
              <Link
                data-testid="help-work-order"
                href="/synchub?new=service_request"
              >
                Send a work order instead.
              </Link>
            </p>
          )}
          {send.error && <p role="alert">{errorMessage(send.error)}</p>}
          <button
            data-testid="help-send"
            className="btn btn-primary"
            disabled={send.isPending}
          >
            Send
          </button>
        </form>
      ) : (
        <button
          className="btn btn-secondary"
          data-testid="help-ask"
          onClick={() => {
            confirm(false);
            set("ask", true);
          }}
        >
          Ask a question
        </button>
      )}
      <h3>Your requests</h3>
      {query.error && <Failed retry={query.refetch} />}
      {query.isLoading && <p>Loading requests…</p>}
      {query.data && !query.error && !list.length && <p>No requests yet.</p>}
      {ticket ? (
        <section className="sp-stack" key={ticket.id}>
          <b>
            #{ticket.number} · {ticket.subject}
          </b>
          <span>{labels[ticket.status]}</span>
          <WriteBack ticket={ticket} />
        </section>
      ) : (
        query.data && value !== "ask" && <p role="alert">Request not found.</p>
      )}
      {list
        .filter((t) => t !== ticket)
        .map((t) => (
          <button
            key={t.id}
            className="sp-row"
            data-testid={"help-thread-" + t.id}
            onClick={() => {
              confirm(false);
              set(t.id, true);
            }}
          >
            <b>{t.subject}</b>
            <span>
              {labels[t.status]}
              {t.unseen ? " · New reply" : ""}
            </span>
          </button>
        ))}
    </Panel>
  );
}
