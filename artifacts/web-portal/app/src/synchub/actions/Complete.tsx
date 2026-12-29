import { Dates } from "./PlanDate";
import { Text, Files, type Props } from "./Fields";
import { itemDate } from "../model";
import { PlacePicker } from "../../place/PlacePicker";
import { NOWHERE, type Place } from "../../place/usePlaces";
/** Kept with the typed answers, so it comes back with the rest of a draft. */
export const placeOf = (p: Pick<Props, "d" | "item">): Place =>
  p.d.v.place ? JSON.parse(p.d.v.place) : p.item.asset ? { items: [p.item.asset.id], whole: false } : NOWHERE;
function Where(p: Props) {
  const { lat, lng } = p.item.location;
  return (
    <PlacePicker
      communityId={p.item.communityId}
      category={p.item.category}
      pin={lat != null && lng != null ? [lng, lat] : null}
      from={p.item.asset?.id}
      value={placeOf(p)}
      change={(place) => p.set("place", JSON.stringify(place))}
    />
  );
}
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
      {!invoice && <Where {...p} />}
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
