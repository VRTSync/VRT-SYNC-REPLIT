import type { HubItem, HubEvent } from "../api";
import { nextStep, revisionNote } from "../model";
import { registered } from "./actions";
import { Icon } from "../../shell/icons";
export function NextStep({ item, events }: { item: HubItem; events: HubEvent[] }) {
  const card = nextStep(item, revisionNote(events));
  return (
    <div className={"ib-next " + card.tone} data-testid="next-step">
      <Icon
        name={card.tone === "green" ? "tick" : card.tone === "orange" || card.tone === "red" ? "alert" : "clock"}
        size={20}
      />
      <div>
        <strong>{card.title}</strong>
        {card.context && <p>{card.context}</p>}
      </div>
      {registered(item)
        .filter((a) => a.style !== "menu")
        .map((a) => (
          <button className={"btn " + a.style} key={a.key} data-testid={"action-" + a.key} onClick={a.open}>
            {a.label}
          </button>
        ))}
    </div>
  );
}
