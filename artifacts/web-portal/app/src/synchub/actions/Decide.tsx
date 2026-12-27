import { useQuery } from "@tanstack/react-query";
import { filePath, included } from "../api";
import { dollars, eventTime } from "../model";
import { useMe } from "../../session";
import { Radio, Text, type Props } from "./Fields";
export const recommendations: Record<string, string> = {
  approve: "I recommend approving",
  none: "No recommendation",
  decline: "I recommend declining",
};
const recommends: Record<string, string> = {
  approve: "Recommends approving",
  none: "No recommendation",
  decline: "Recommends declining",
};
export function PriceTop(p: Props) {
  const i = p.item,
    a = i.price,
    s = i.screening;
  const q = useQuery({
    queryKey: ["synchub", "included", i.id, a?.round],
    queryFn: ({ signal }) => included(i.id, signal),
    retry: false,
  });
  if (!a) return null;
  const over = a.overLimit;
  return (
    <>
      <div className={"aw-price " + (over ? "over" : "")}>
        <strong>{dollars(a.cents)}</strong>
        <small>
          {i.contractor?.name} · {eventTime(a.sentAt)}
        </small>
        <div className="aw-bar">
          <i
            style={{ width: `${(100 * Math.min(a.cents, a.limitCents)) / Math.max(a.cents, a.limitCents, 1)}%` }}
          />
        </div>
        {a.limitCents
          ? `${dollars(Math.abs(a.cents - a.limitCents))} ${over ? "over" : "under"} the ${dollars(a.limitCents)} limit`
          : "The HOA Admin approves every price on this property"}
      </div>
      {q.isError ? (
        <button className="linkbtn" data-testid="retry-included" onClick={() => void q.refetch()}>
          Couldn't load what's included. Try again
        </button>
      ) : q.isPending ? (
        "Checking what’s included…"
      ) : (
        q.data && <p>{q.data}</p>
      )}
      {a.quotePdf && (
        <a data-testid="aw-quote-link" href={filePath(a.quotePdf.fileId)} target="_blank" rel="noopener noreferrer">
          {a.quotePdf.name || "Quote PDF"} ↗
        </a>
      )}
      {p.role === "hoa_admin" &&
        over &&
        (s ? (
          <div className={s.rec === "approve" ? "info" : s.rec === "decline" ? "danger" : "warn"}>
            <b>{recommends[s.rec]}</b> · {s.by}
            <div>{s.note}</div>
          </div>
        ) : (
          a.limitCents > 0 && <div className="warn">The Property Manager hasn't reviewed this price yet. You can still decide.</div>
        ))}
    </>
  );
}
/** One tap agrees to these exact words. The server saves them with the name, role and time. */
export function Statement({ text }: { text?: string }) {
  const me = useMe().data?.user;
  if (!text) return null;
  return (
    <div className="aw-sign" data-testid="aw-statement">
      <p>{text}</p>
      <small>
        Saved word for word as {me?.displayName ?? "you"}, {viewerRole[me?.role ?? ""]}, with the date and time.
      </small>
    </div>
  );
}
const viewerRole: Record<string, string> = { property_manager: "Property Manager", hoa_admin: "HOA Admin" };
export function Decide(p: Props) {
  const decline = p.action === "decline",
    close = p.d.v.mode === "close",
    said = p.item.price?.statements;
  return (
    <>
      <PriceTop {...p} />
      {decline && (
        <>
          <Radio
            p={p}
            name="mode"
            label="Decision *"
            options={{ revise: "Ask for a revised price", close: "Decline and close" }}
          />
          {close && (
            <div className="danger">The work order closes as Declined. The contractor and whoever sent it are told.</div>
          )}
        </>
      )}
      <Statement text={decline ? (close ? said?.decline : undefined) : said?.approve} />
      <Text
        p={p}
        label={!decline ? "Add a note (optional)" : close ? "Why (optional) · the contractor sees this" : "What needs to change in the price *"}
      />
      {!decline && (
        <div>
          Not ready to approve?{" "}
          <button className="linkbtn" data-testid="to-decline" onClick={() => p.switchTo("decline")}>
            Decline or ask for a new price ›
          </button>
        </div>
      )}
    </>
  );
}
