import { HistoryText } from "../item/History";
export function StepLine({ text }: { text: string }) {
  return (
    <div className="cv-step" data-testid="message-step">
      <span>
        <HistoryText text={text} />
      </span>
    </div>
  );
}
