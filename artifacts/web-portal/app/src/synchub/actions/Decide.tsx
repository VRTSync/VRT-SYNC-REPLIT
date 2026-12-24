import { useQuery } from "@tanstack/react-query";
import { filePath, included } from "../api";
import { dollars, eventTime } from "../model";
import { Radio, Text, type Props } from "./Fields";
export const recommendations: Record<string, string> = {
  approve: "Recommend approving",
  none: "No recommendation",
  decline: "Recommend declining",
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
        {dollars(Math.abs(a.cents - a.limitCents))} {over ? "over" : "under"} the {dollars(a.limitCents)} limit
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
            <b>{recommendations[s.rec]}</b> · {s.by}
            <div>{s.note}</div>
          </div>
        ) : (
          <div className="warn">Not screened yet</div>
        ))}
    </>
  );
}
export function Decide(p: Props) {
  const decline = p.action === "decline";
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
          {p.d.v.mode === "close" && (
            <div className="danger">The item closes as Declined. The contractor and whoever sent it are told.</div>
          )}
        </>
      )}
      <Text p={p} label={decline ? "Why *" : "Note *"} />
    </>
  );
}
