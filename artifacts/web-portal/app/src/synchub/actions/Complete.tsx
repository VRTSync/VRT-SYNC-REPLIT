import { Dates } from "./PlanDate";
import { Text, Files, type Props } from "./Fields";
import { itemDate } from "../model";
export function Completion(p: Props) {
  const invoice = p.item.status.key === "work_done";
  return (
    <>
      {invoice ? (
        <div className="info">
          Work done {itemDate(p.item.completion?.on)} · {p.item.completion?.photoCount} crew photos
        </div>
      ) : (
        <Dates {...p} />
      )}
      <Files p={p} required={!invoice && p.item.requireCompletionPhoto} />
      {!invoice && <Text p={p} label="Note (optional)" />}
    </>
  );
}
export function Complete(p: Props) {
  return (
    <>
      <Completion {...p} />
      {p.item.type === "extra_work" && <Files p={p} pdf="Final invoice PDF" required />}
    </>
  );
}
