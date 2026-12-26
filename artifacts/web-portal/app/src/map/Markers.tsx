import { useEffect, useMemo, useState, useRef, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import gl, { type Map as GL } from "maplibre-gl";
import { CategoryIcon } from "../synchub/CategoryTile";
import { propertyInitials, propertyColor } from "../ui/PropertyBadge";
import { motion as m } from "./motion";
import { move } from "./engine";
import type { XY, Work } from "./data";
export function Pin({ map, p, cls, children }: { map: GL; p: XY; cls: string; children: ReactNode }) {
  const [el] = useState(() => document.createElement("div"));
  const [x, y] = p;
  const marker = useRef<gl.Marker | null>(null);
  useEffect(() => {
    el.className = cls;
    const pin = new gl.Marker({
      element: el,
      anchor: ["mring", "mtruck", "mv-finished"].includes(cls) ? "center" : "bottom",
    })
      .setLngLat([x, y])
      .addTo(map);
    marker.current = pin;
    return () => {
      marker.current = null;
      pin.remove();
    };
  }, [map, el, cls]);
  useEffect(() => {
    marker.current?.setLngLat([x, y]);
  }, [x, y]);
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
  workView = false,
}: {
  map: GL;
  list: Place[];
  select: (id: string) => void;
  selected?: string;
  left: boolean;
  simple: boolean;
  dropped: Set<string>;
  all?: boolean;
  workView?: boolean;
}) {
  const [spread, expand] = useState("");
  const [zoom, set] = useState(map.getZoom());
  const limit = all ? m.propertyLimit : m.workLimit;
  useEffect(() => {
    const update = () => {
      set(map.getZoom());
      expand("");
    };
    map.on("zoomend", update);
    return () => {
      map.off("zoomend", update);
    };
  }, [map]);
  const clusters = useMemo(() => {
    if (all && list.length <= limit) return list.map((p) => [p]);
    if (!all) {
      const groups: Place[][] = [];
      const radius = list.length > limit ? 75 : 38;
      for (const a of list) {
        const p = map.project(a.p);
        const group =
          a.id !== selected &&
          groups.find((g) => g[0].id !== selected && map.project(g[0].p).dist(p) < radius);
        if (group) group.push(a);
        else groups.push([a]);
      }
      return groups;
    }
    const buckets = new Map<string, Place[]>();
    for (const a of list) {
      const p = map.project(a.p);
      const key = zoom >= 21 ? a.id : `${Math.floor(p.x / 100)}:${Math.floor(p.y / 90)}`;
      const bucket = buckets.get(key) || [];
      bucket.push(a);
      buckets.set(key, bucket);
    }
    return [...buckets.values()];
  }, [map, list, zoom, limit, all, selected]);
  return clusters.map((group, i) => {
    const { id, p, work: w, name, count } = group[0];
    if (!all && group.length > 1 && spread === id) {
      return group.map((a, j) => {
        const angle = (2 * Math.PI * j) / group.length;
        const radius = Math.max(32, group.length * 8);
        return (
          <Pin key={a.id} map={map} p={p} cls="mw0">
            <div
              style={{ transform: `translate(${Math.cos(angle) * radius}px,${Math.sin(angle) * radius}px)` }}
            >
              <Drop
                {...{ dropped, simple, select }}
                id={a.id}
                selected={a.id === selected}
                work={a.work}
                name={a.name}
                index={j}
              />
            </div>
          </Pin>
        );
      });
    }
    if (group.length > 1) {
      return (
        <Pin key={"group" + id} map={map} p={p} cls={all ? "mprop" : "mv-cluster"}>
          <button
            data-testid={"cluster-" + id}
            aria-label={`${all ? "Zoom to" : "Show"} ${group.length} pins`}
            onClick={(e) => {
              e.stopPropagation();
              if (!all && group.length <= 12) {
                expand(id);
                return;
              }
              if (!all && zoom >= m.max) {
                expand(id);
                return;
              }
              move(
                map,
                [p],
                m.pick,
                left,
                false,
                simple,
                Math.min(m.max, map.getZoom() + 2),
                false,
                all,
                workView,
              );
            }}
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
  const [fresh, finish] = useState(() => !dropped.has(id));
  useEffect(() => {
    dropped.add(id);
  }, [id, dropped]);
  return (
    <button
      data-testid={(w ? "work-pin-" : "property-pin-") + id}
      onAnimationEnd={() => finish(false)}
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
