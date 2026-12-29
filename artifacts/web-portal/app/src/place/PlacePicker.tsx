import { lazy, Suspense, useMemo, useState } from "react";
import type { XY } from "../map/data";
import { useMapConfig } from "../dashboard/useDashboard";
import { Icon } from "../shell/icons";
import { find, near, NOWHERE, placed, usePlaces, type Place, type Spot } from "./usePlaces";
import "../styles/place.css";

const PlaceMap = lazy(() => import("./PlaceMap"));

/** Never required. Left empty, the work goes to VRTSync staff to place. */
export function PlacePicker({ communityId, category, pin = null, value, change, staff = false, from }: {
  communityId: string;
  category: string;
  pin?: XY | null;
  value: Place;
  change: (p: Place) => void;
  staff?: boolean;
  /** Item the work order was sent for, already chosen. */
  from?: string;
}) {
  const q = usePlaces(communityId, category);
  const [text, type] = useState("");
  const [mapOpen, setMapOpen] = useState(staff);
  const token = useMapConfig(mapOpen).data?.mapboxToken;
  const p = q.data;
  const close = useMemo(() => (p ? near(p, pin) : []), [p, pin?.[0], pin?.[1]]);
  const results = p ? find(p, text) : [];
  const toggle = (id: string) =>
    change({ whole: false, items: value.items.includes(id) ? value.items.filter((x) => x !== id) : [...value.items, id].slice(-20) });
  const row = (i: Spot & { feet?: number }) => {
    const on = value.items.includes(i.id);
    return (
      <button key={i.id} type="button" className={"pl-row" + (on ? " is-on" : "")} aria-pressed={on} onClick={() => toggle(i.id)} data-testid={"place-" + i.id}>
        <span className="pl-tick">{on && <Icon name="tick" size={13} />}</span>
        <b>{i.name}</b>
        <small>{i.id === from ? "From the work order" : i.feet !== undefined ? (i.feet < 15 ? "At the pin" : i.feet + " ft from the pin") : ""}</small>
      </button>
    );
  };
  const extra = value.items.filter((id) => !close.some((c) => c.id === id)).flatMap((id) => p?.byId.get(id) ?? []);
  return (
    <fieldset className="pl" data-testid="place-picker">
      <legend>Where was this work? {!staff && <small>Optional</small>}</legend>
      {q.isPending && communityId ? (
        <p className="usr-muted-p" role="status">Finding what is close by</p>
      ) : (
        <>
          {!value.whole && (close.length > 0 || extra.length > 0) && (
            <div className="pl-list">
              {extra.map(row)}
              {close.map(row)}
            </div>
          )}
          {!value.whole && p && p.items.length > 0 && (
            <>
              <div className="pl-find">
                <Icon name="search" size={15} />
                <input type="search" value={text} onChange={(e) => type(e.target.value)} placeholder={category === "irrigation" ? "Find another, like C zone 11" : category === "tree" ? "Find another, like spruce" : "Find something on the map"} aria-label="Find something on the map" data-testid="place-search" />
              </div>
              {text.trim() && (
                <div className="pl-list" data-testid="place-results">
                  {results.length ? results.map(row) : <p className="usr-muted-p">Nothing by that name. Try the map.</p>}
                </div>
              )}
            </>
          )}
          <div className="pl-more">
            {!value.whole && p && p.items.length > 0 && !staff && (
              <button type="button" className={mapOpen ? "is-on" : ""} aria-expanded={mapOpen} onClick={() => setMapOpen(!mapOpen)} data-testid="place-open-map">
                <Icon name="map" size={15} /> {mapOpen ? "Hide the map" : "Pick on the map"}
              </button>
            )}
            <button type="button" className={value.whole ? "is-on" : ""} aria-pressed={value.whole} onClick={() => change(value.whole ? NOWHERE : { items: [], whole: true })} data-testid="place-whole">
              <Icon name="home" size={15} /> Whole property
            </button>
          </div>
          {mapOpen && !value.whole && p && (
            token ? (
              <Suspense fallback={<div className="pl-map" />}><PlaceMap places={p} token={token} pin={pin} chosen={value.items} toggle={toggle} /></Suspense>
            ) : (
              <div className="pl-map" />
            )
          )}
          {!staff && !placed(value) && <p className="pl-skip" data-testid="place-skip">Not sure? Leave it. VRTSync will put it on the map for you.</p>}
        </>
      )}
    </fieldset>
  );
}
