import { filePath, type HubItem, type HubEvent } from "../api";
import { nextStep, revisionNote } from "../model";
import { registered } from "./actions";
import { Icon } from "../../shell/icons";
export function NextStep({ item, events }: { item: HubItem; events: HubEvent[] }) {
  const card = nextStep(item, revisionNote(events));
  const pdf = item.completion?.invoicePdf ?? item.finish?.pdf;
  return (
    <div className={"ib-next " + card.tone} data-testid="next-step">
      <Icon
        name={card.tone === "green" ? "tick" : card.tone === "orange" || card.tone === "red" ? "alert" : "clock"}
        size={20}
      />
      <div>
        <strong>{card.title}</strong>
        {card.context && <p>{card.context}</p>}
        {pdf && (
          <a
            className="ib-pdf"
            data-testid="finish-pdf"
            href={filePath(pdf.fileId)}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Icon name="file" size={15} /> {item.completion?.invoicePdf ? "Open the final invoice" : "Open the PDF"}
          </a>
        )}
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
