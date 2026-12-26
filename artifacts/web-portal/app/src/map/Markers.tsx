import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Marker, type Map as GL } from "maplibre-gl";
import { CategoryIcon } from "../synchub/CategoryTile";
import { propertyInitials, propertyColor } from "../ui/PropertyBadge";
import { motion as m } from "./motion";
import { move } from "./engine";
import type { XY, Work } from "./data";
export function Pin({ map, p, cls, children }: { map: GL; p: XY; cls: string; children: ReactNode }) {
  const [el] = useState(() => document.createElement("div"));
  const [x, y] = p;
  useEffect(() => {
    el.className = cls;
    const pin = new Marker({ element: el, anchor: cls === "mring" ? "center" : "bottom" })
      .setLngLat([x, y])
      .addTo(map);
    return () => {
      pin.remove();
    };
  }, [map, x, y, el, cls]);
  return createPortal(children, el);
}
export type Place = { id: string; p: XY; name: string; count?: number; work?: Work };
export function Markers({
  map,
  list,
  select,
  selected,
  left,
  simple,
  dropped,
  all = false,
}: {
  map: GL;
  list: Place[];
  select: (id: string) => void;
  selected?: string;
  left: boolean;
  simple: boolean;
  dropped: Set<string>;
  all?: boolean;
}) {
  const [zoom, set] = useState(map.getZoom());
  const limit = all ? m.propertyLimit : m.workLimit;
  useEffect(() => {
    if (list.length <= limit) return;
    const update = () => set(map.getZoom());
    map.on("moveend", update);
    return () => {
      map.off("moveend", update);
    };
  }, [map, list, limit]);
  const clusters = useMemo(() => {
    if (list.length <= limit) return list.map((p) => [p]);
    const buckets = new Map<string, Place[]>();
    for (const a of list) {
      const p = map.project(a.p);
      const key = zoom >= 21 ? a.id : `${Math.floor(p.x / 100)}:${Math.floor(p.y / 90)}`;
      const bucket = buckets.get(key) || [];
      bucket.push(a);
      buckets.set(key, bucket);
    }
    return [...buckets.values()];
  }, [map, list, zoom, limit]);
  return clusters.map((group, i) => {
    const { id, p, work: w, name, count } = group[0];
    if (group.length > 1) {
      return (
        <Pin key={"group" + id} map={map} p={p} cls="mprop">
          <button
            data-testid={"cluster-" + id}
            aria-label={`Zoom to ${group.length} pins`}
            onClick={() =>
              move(map, [p], m.pick, left, false, simple, Math.min(m.max, map.getZoom() + 2), false, all)
            }
          >
            <span>{group.length}</span>
          </button>
        </Pin>
      );
    }
    return (
      <Pin key={id} map={map} p={p} cls={w ? "mw0" : "mprop"}>
        <Drop
          id={id}
          dropped={dropped}
          simple={simple}
          index={i}
          select={select}
          selected={selected === id}
          work={w}
          name={name}
          count={count}
        />
      </Pin>
    );
  });
}
function Drop({
  id,
  dropped,
  simple,
  index,
  select,
  selected,
  work: w,
  name,
  count,
}: {
  id: string;
  dropped: Set<string>;
  simple: boolean;
  index: number;
  select: (id: string) => void;
  selected: boolean;
  work?: Work;
  name: string;
  count?: number;
}) {
  const [fresh] = useState(() => !dropped.has(id));
  useEffect(() => {
    dropped.add(id);
  }, [id, dropped]);
  return (
    <button
      data-testid={(w ? "work-pin-" : "property-pin-") + id}
      aria-label={name}
      className={
        (w ? "mwp" + (w.safety ? " sf" : "") + (selected ? " on" : "") : "") +
        (fresh && !simple ? " dr" : " still")
      }
      style={
        { "--d": index * (w ? m.work[5] : m.property[2]) + "ms", "--pc": propertyColor(id) } as CSSProperties
      }
      onClick={(e) => {
        e.stopPropagation();
        select(id);
      }}
    >
      <i>{w ? <CategoryIcon category={w.category} /> : <b>{propertyInitials(name)}</b>}</i>
      <span>
        {name}
        {!!count && <em>{count}</em>}
      </span>
    </button>
  );
}
