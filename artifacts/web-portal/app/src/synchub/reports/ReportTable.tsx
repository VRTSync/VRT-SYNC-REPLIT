import { useLocation } from "wouter";
import { dollars } from "../model";
type Person = { name: string; role: string };
type Base = { number: number; title: string; itemId: string; community: string };
type Outside = Base & { reason: string; outsideCompany: string | null; markedBy: Person | null; markedAt: string };
type Override = Base & {
  overrideId: string;
  reason: string;
  action: string;
  amountCents: number | null;
  authorizedBy: Person;
  authorizedVia: string;
  recordedAt: string;
  staffName: string;
  state: string;
  stateCode: string;
  answerNote: string | null;
  answeredAt: string | null;
};
export type Report = {
  rows: (Outside | Override)[];
  countsByReason?: Record<string, number>;
  countsByState?: Record<string, number>;
};
const date = (at: string) =>
  new Date(at).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "America/Denver",
  });
const person = (p: Person | null) =>
  p ? (
    <>
      {p.name}
      <small>{p.role}</small>
    </>
  ) : (
    "None"
  );
export function ReportTable({ outside, rows }: { outside: boolean; rows: Report["rows"] }) {
  const [, navigate] = useLocation();
  const cols = outside
    ? ["Why", "Who did the work", "Marked by", "Date"]
    : ["Decision", "Authorized by", "How", "Recorded", "Answer"];
  return (
    <div className="hf-table" data-testid="report-table">
      <table>
        <thead>
          <tr>
            {["Work order", "Property", ...cols].map((c) => (
              <th key={c}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const id = "overrideId" in r ? r.overrideId : r.itemId;
            const open = () => navigate("/synchub/items/" + encodeURIComponent(r.itemId));
            return (
              <tr
                key={id}
                tabIndex={0}
                data-testid={"report-row-" + id}
                onClick={open}
                onKeyDown={(e) => {
                  if (e.key === "Enter") open();
                }}
              >
                <td>
                  <b>{r.title}</b>
                  <small>#{r.number}</small>
                </td>
                <td>{r.community}</td>
                {!("overrideId" in r) ? (
                  <>
                    <td>{r.reason}</td>
                    <td>{r.outsideCompany || "Not named"}</td>
                    <td>{person(r.markedBy)}</td>
                    <td>{date(r.markedAt)}</td>
                  </>
                ) : (
                  <>
                    <td>
                      {r.action} {r.amountCents != null && dollars(r.amountCents)}
                    </td>
                    <td>{person(r.authorizedBy)}</td>
                    <td>{r.authorizedVia}</td>
                    <td>
                      {date(r.recordedAt)}
                      <small>{r.staffName}</small>
                    </td>
                    <td>
                      <span
                        className={
                          "hf-pill " +
                          ({ confirmed: "green", disputed: "red", pending: "amber" }[r.stateCode] || "")
                        }
                      >
                        {r.stateCode === "pending" ? "Waiting to confirm" : r.state}
                      </span>
                      {r.answeredAt && <small>{date(r.answeredAt)}</small>}
                      {r.answerNote && <small>{r.answerNote}</small>}
                    </td>
                  </>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
