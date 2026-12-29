import { useEffect, useState } from "react";
import { Link, useSearch } from "wouter";
import { roleLabel } from "@workspace/roles";
import { Section } from "../ui/Section";
import { PageBand } from "../ui/PageBand";
import { PropertyBadge } from "../ui/PropertyBadge";
import { errorMessage } from "../api";
import { PlaceQueue } from "../place/PlaceQueue";
import {
  Failed,
  Panel,
  Conversation,
  useSupport,
  useSend,
  useParam,
  staffPath,
  type SupportQueue,
  type SupportRow,
  type SupportDetail,
} from "./common";
const names = {
  new: "New",
  working: "Working on it",
  waiting: "Waiting on customer",
  solved: "Solved",
};
function age(iso: string) {
  const mins = Math.floor((Date.now() - Date.parse(iso)) / 60000);
  return mins < 1
    ? "Just now"
    : mins < 60
      ? mins + "m ago"
      : mins < 1440
        ? Math.floor(mins / 60) + "h ago"
        : Math.floor(mins / 1440) + "d ago";
}
function Person({ row: r }: { row: SupportRow }) {
  return (
    <span>
      {r.person || "Removed account"} ·{" "}
      {r.role
        ? roleLabel(r.role)
        : r.source === "sign_in"
          ? "Sign-in help"
          : "Customer"}
    </span>
  );
}
function Place({ row: r }: { row: SupportRow }) {
  return (
    <span className="sp-place">
      {r.communityId && r.community && (
        <PropertyBadge id={r.communityId} name={r.community} size={20} />
      )}
      {r.community || "No property"}
      {r.source === "sign_in" && " · Not checked"}
    </span>
  );
}
function Row({ row: r, href }: { row: SupportRow; href: string }) {
  return (
    <Link data-testid={"ticket-" + r.id} className="sp-row" href={href}>
      <span className="sp-title">
        <b>{r.subject}</b>
        <Person row={r} />
      </span>
      <Place row={r} />
      <span className={"sp-status " + r.status}>{names[r.status]}</span>
      <small>{age(r.createdAt)}</small>
    </Link>
  );
}
export function SupportCard({ communityId }: { communityId?: string }) {
  const filter = communityId
    ? "?communityId=" + encodeURIComponent(communityId)
    : "";
  const q = useSupport<SupportQueue>(staffPath + filter);
  const rows = (q.data?.requests ?? [])
    .filter((r) => communityId || r.status !== "waiting")
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  return (
    <Section
      title="Support requests"
      className="sp-card"
      icon="inbox"
      tone={rows.length ? "amber" : "teal"}
      count={q.data ? rows.length : undefined}
      action={
        <Link
          className="vrt-sec-action"
          href={"/support" + filter}
          data-testid="support-all"
        >
          See all
        </Link>
      }
    >
      {q.error ? (
        <Failed retry={q.refetch} />
      ) : q.isLoading ? (
        "Loading requests…"
      ) : rows.length ? (
        rows
          .slice(0, 5)
          .map((r) => (
            <Row
              key={r.id}
              row={r}
              href={"/support?id=" + encodeURIComponent(r.id)}
            />
          ))
      ) : communityId ? (
        "No open requests."
      ) : (
        "No requests waiting on us."
      )}
    </Section>
  );
}
function Answer({ r }: { r: SupportDetail }) {
  const send = useSend(),
    [reply, setReply] = useState(""),
    [note, setNote] = useState("");
  const path = staffPath + "/" + encodeURIComponent(r.id);
  const locked = r.source === "sign_in",
    person = r.userId || r.matchId,
    name = r.person?.trim().split(/\s+/)[0] || "The customer";
  return (
    <>
      <h3>{r.subject}</h3>
      <Person row={r} />
      <Place row={r} />
      <b>
        {names[r.status]} · {age(r.createdAt)}
      </b>
      <small>Sent from: {locked ? "Sign in" : r.page || "VRTSync"}</small>
      {locked && (
        <>
          <div className="sp-message sp-note">
            They can't get into VRTSync, so a reply here won't reach them. Call
            or email them using the details already on file, not the ones in
            this request. Make sure it's really them before you reset the
            password.
          </div>
          <b>
            {r.matchId
              ? "Account match: " + r.matchName
              : "No unique account match"}
          </b>
          <div className="sp-message">
            <b>They wrote · Not checked</b>
            <p>
              {[
                r.contactName,
                r.contactUsername,
                r.contactCommunity,
                r.contactReach,
              ].join("\n")}
            </p>
          </div>
        </>
      )}
      <div className="sp-actions">
        {person && (
          <Link
            data-testid="support-person"
            href={"/users?person=" + encodeURIComponent(person)}
          >
            Open the person
          </Link>
        )}
        {r.communityId && (
          <Link
            data-testid="support-place"
            href={"/communities/" + encodeURIComponent(r.communityId)}
          >
            Open the community
          </Link>
        )}
        <Link
          data-testid="support-add"
          href={
            "/users?add=1" +
            (r.communityId
              ? "&community=" + encodeURIComponent(r.communityId)
              : "")
          }
        >
          Add a person
        </Link>
      </div>
      <Conversation messages={r.messages} />
      {!locked && r.userId && (
        <section className="sp-stack">
          <label>
            Reply
            <small>
              {name}{" "}
              {r.communityId
                ? "gets an alert and sees this in VRTSync"
                : "sees this in VRTSync without a bell alert"}
            </small>
            <textarea
              data-testid="staff-reply"
              maxLength={4000}
              disabled={send.isPending}
              value={reply}
              onChange={(e) => setReply(e.target.value)}
            />
          </label>
          <button
            className="btn btn-primary"
            data-testid="staff-send"
            disabled={send.isPending || !reply.trim()}
            onClick={() =>
              send.mutate(
                {
                  path: path + "/messages",
                  body: { body: reply, internal: false },
                },
                { onSuccess: () => setReply("") },
              )
            }
          >
            Send reply
          </button>
        </section>
      )}
      <section className="sp-message sp-note sp-stack">
        <label>
          {locked ? "What you did" : "Staff note"}
          <small>
            Only staff can see this. Marking solved saves this as a private
            closing note.
          </small>
          <textarea
            data-testid="staff-note"
            value={note}
            disabled={send.isPending}
            maxLength={4000}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        <div className="sp-actions">
          <button
            className="btn btn-secondary"
            data-testid="staff-save"
            disabled={!note.trim() || send.isPending}
            onClick={() =>
              send.mutate(
                {
                  path: path + "/messages",
                  body: { body: note, internal: true },
                },
                { onSuccess: () => setNote("") },
              )
            }
          >
            Save as staff note
          </button>
          {r.status !== "solved" && (
            <button
              data-testid="staff-solve"
              className="btn btn-secondary"
              disabled={send.isPending || !!reply.trim()}
              onClick={() =>
                send.mutate(
                  { path: path + "/solve", body: note.trim() ? { note } : {} },
                  { onSuccess: () => setNote("") },
                )
              }
            >
              Mark solved
            </button>
          )}
        </div>
      </section>
      {send.error && <p role="alert">{errorMessage(send.error)}</p>}
    </>
  );
}
export default function Queue() {
  const [search, find] = useState(""),
    [status, filter] = useState<"open" | "solved">("open");
  const [said, say] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => say(""), 3500);
    return () => clearTimeout(timer);
  }, [said]);
  const community = new URLSearchParams(useSearch()).get("communityId");
  const { value: id, set } = useParam("id");
  const query = new URLSearchParams({ status, q: search });
  if (community) query.set("communityId", community);
  const q = useSupport<SupportQueue>(staffPath + "?" + query),
    detail = useSupport<SupportDetail>(
      staffPath + "/" + encodeURIComponent(id || ""),
      !!id,
    );
  return (
    <div className="st-page sp-queue">
      <PageBand
        title="Support"
        kicker="VRTSYNC STAFF"
        icon="inbox"
        sub="Help requests from people using VRTSync."
        actions={
          <Link
            data-testid="support-home"
            className="btn btn-secondary"
            href="/"
          >
            ← Customers
          </Link>
        }
      />
      <PlaceQueue toast={say} />
      {said && <div className="usr-toast" role="status">{said}</div>}
      <Section title="Requests" icon="inbox" tone="amber">
        <div className="sp-actions">
          <input
            type="search"
            aria-label="Search support"
            data-testid="support-search"
            placeholder="Search requests or people"
            value={search}
            maxLength={200}
            onChange={(e) => find(e.target.value)}
          />
          {(["open", "solved"] as const).map((k) => (
            <button
              key={k}
              aria-pressed={status === k}
              data-testid={"support-" + k}
              className={
                "btn " + (status === k ? "btn-primary" : "btn-secondary")
              }
              onClick={() => filter(k)}
            >
              {k === "open" ? "Open" : "Solved"} {q.data?.counts?.[k]}
            </button>
          ))}
          {community && (
            <Link data-testid="support-clear" href="/support">
              All communities
            </Link>
          )}
        </div>
        {q.error ? (
          <Failed retry={q.refetch} />
        ) : q.isLoading ? (
          "Loading requests…"
        ) : q.data?.requests?.length ? (
          q.data.requests.map((r) => (
            <Row
              key={r.id}
              row={r}
              href={
                "/support?" +
                new URLSearchParams({
                  ...(community ? { communityId: community } : {}),
                  id: r.id,
                })
              }
            />
          ))
        ) : (
          <p className="sp-empty">
            No {status} requests{search ? " match your search" : ""}.
          </p>
        )}
      </Section>
      {id && (
        <Panel
          title={"Request " + (detail.data ? "#" + detail.data.number : "")}
          close={() => set(null, true)}
        >
          {detail.error && <Failed retry={detail.refetch} />}
          {detail.data ? (
            <Answer key={id} r={detail.data} />
          ) : (
            !detail.error && "Loading request…"
          )}
        </Panel>
      )}
    </div>
  );
}
