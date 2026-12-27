import { useState } from "react";
import { Section } from "../../ui/Section";
import type { HubEvent } from "../api";
import { decodeText, eventTime } from "../model";
// Construct React text nodes instead of inserting server HTML.
export function HistoryText({ text }: { text: string }) {
  return (
    <>
      {text
        .split(/(<b>[^<]*<\/b>)/g)
        .map((s, n) =>
          n % 2 ? <b key={n}>{decodeText(s.slice(3, -4))}</b> : decodeText(s.replace(/<[^>]*>/g, "")),
        )}
    </>
  );
}
const chips = { all: "Everything", step: "Steps", money: "Prices and approvals", people: "People and messages" };
export function History({
  events,
  loading,
  error,
  retry,
}: {
  events: HubEvent[];
  loading: boolean;
  error: boolean;
  retry: () => void;
}) {
  const [chip, set] = useState("all");
  return (
    <Section
      title="History"
      icon="clock"
      tone="gray"
      data-testid="history"
      action={
        <button className="linkbtn" data-testid="history-print" onClick={() => window.print()}>
          Save as PDF
        </button>
      }
    >
      <div className="ib-chips">
        {Object.entries(chips).map(([k, label]) => (
          <button key={k} data-testid={"history-" + k} aria-pressed={chip === k} onClick={() => set(k)}>
            {label}
          </button>
        ))}
      </div>
      {loading ? (
        "Loading history…"
      ) : error ? (
        <p>
          Couldn't load history.{" "}
          <button className="linkbtn" data-testid="retry-history" onClick={retry}>
            Try again
          </button>
        </p>
      ) : (
        events.map((e, n) => (
          <div
            key={n}
            className={
              "ib-event " +
              e.tone +
              (chip === "all" || chip === e.group || (chip === "step" && e.group === "alert") ? "" : " filtered")
            }
          >
            <i />
            <div>
              <HistoryText text={e.text} />
              <small>{eventTime(e.at)}</small>
            </div>
          </div>
        ))
      )}
      <p className="ib-muted">
        Everyone on the work order sees the same history. Messages stay in their lanes; deletes show who and when, not
        what.
      </p>
    </Section>
  );
}
