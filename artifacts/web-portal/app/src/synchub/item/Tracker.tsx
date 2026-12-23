import type { HubItem, HubEvent } from "../api";
import { trackerSteps } from "../model";
export function Tracker({ item, events }: { item: HubItem; events: HubEvent[] }) {
  return (
    <ol className="ib-track" data-testid="tracker">
      {trackerSteps(item, events).map((s) => (
        <li key={s.label} className={s.state}>
          <i>{s.state === "done" ? "✓" : ""}</i>
          {s.label}
          <small>{s.note}</small>
        </li>
      ))}
    </ol>
  );
}
