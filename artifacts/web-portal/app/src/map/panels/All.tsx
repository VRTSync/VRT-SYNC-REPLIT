import { useState, useMemo, useEffect, useRef } from "react";
import { PropertyBadge } from "../../ui/PropertyBadge";
import type { DashboardProperty } from "../../dashboard/types";
import { Markers, type Place } from "../Markers";
import { motion } from "../motion";
import { move } from "../engine";
import { Tools } from "../Tools";
import type { Common } from "../../pages/Map";
export function All({
  properties,
  staff,
  select,
  common,
}: {
  properties: DashboardProperty[];
  staff: boolean;
  select: (id: string) => void;
  common: Common;
}) {
  const [q, set] = useState(""),
    [full, fill] = useState(false);
  const { map, simple, left, setLeft } = common;
  const [drops] = useState(() => new Set<string>());
  const rows = useMemo(
    () =>
      properties
        .filter((p) => `${p.name} ${p.city || ""}`.toLowerCase().includes(q.trim().toLowerCase()))
        .sort((a, b) => Number(!!b.center) - Number(!!a.center)),
    [properties, q],
  );
  const list = useMemo(
    () =>
      rows.flatMap<Place>((p) =>
        p.center
          ? [{ id: p.id, name: p.name, count: staff ? undefined : p.work?.open, p: [p.center[1], p.center[0]] }]
          : [],
      ),
    [rows, staff],
  );
  const prev = useRef(common.expanded);
  function fit(duration: number = motion.all) {
    if (map)
      move(
        map,
        list.map((a) => a.p),
        duration,
        left,
        false,
        simple,
        motion.max,
        true,
        true,
      );
  }
  useEffect(() => {
    if (prev.current !== common.expanded) {
      map?.resize();
      fit(motion.fullscreen);
      prev.current = common.expanded;
    } else fit();
  }, [list, map, common.expanded]);
  return (
    <>
      {map && <Markers {...{ map, list, select, left, simple }} dropped={drops} all />}
      <Tools {...common} whole={() => fit()} right={false} />
      {left ? (
        <aside id="mleft" className={full ? "all-full" : ""}>
          <header>
            <b>All properties</b>
            <button className="mp-size" data-testid="all-size" onClick={() => fill(!full)}>
              {full ? "Half" : "Full"}
            </button>
            <button data-testid="hide-all" onClick={() => setLeft(false)}>
              Close
            </button>
          </header>
          <input
            type="search"
            data-testid="search-properties"
            placeholder="Find a property"
            aria-label="Find a property"
            value={q}
            onChange={(e) => set(e.target.value)}
          />
          {rows.map((p) => (
            <button key={p.id} className="mp-row" data-testid={"property-" + p.id} onClick={() => select(p.id)}>
              <PropertyBadge {...p} />
              {p.name}
              <small>
                {p.city} · {p.assetCount || p.layerCount ? p.assetCount + " mapped items" : "Not mapped yet"}
                {!staff && p.work ? " · " + p.work.open + " open work orders" : ""}
              </small>
            </button>
          ))}
          {!rows.length && <p>Nothing matches “{q}”</p>}
        </aside>
      ) : (
        <button className="mp-show" data-testid="show-all" onClick={() => setLeft(true)}>
          All properties
        </button>
      )}
    </>
  );
}
