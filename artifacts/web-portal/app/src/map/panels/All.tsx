import { useState, useMemo, useEffect, useRef } from "react";
import { PropertyBadge } from "../../ui/PropertyBadge";
import type { DashboardProperty } from "../../dashboard/types";
import { Markers, type Place } from "../Markers";
import { motion } from "../motion";
import { move } from "../engine";
import { Tools } from "../Tools";
import { Icon } from "../../shell/icons";
import { MapIcon } from "../icons";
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
          ? [
              {
                id: p.id,
                name: p.name,
                count: staff ? undefined : p.work?.open,
                p: [p.center[1], p.center[0]],
              },
            ]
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
            <div>
              <b>All properties</b>
              <small>{properties.length} properties</small>
            </div>
            <button className="mp-size" data-testid="all-size" onClick={() => fill(!full)}>
              {full ? "Half" : "Full"}
            </button>
            <button
              className="mhide"
              data-testid="hide-all"
              aria-label="Hide this panel"
              title="Hide this panel"
              onClick={() => setLeft(false)}
            >
              <MapIcon name="back" size={16} />
            </button>
          </header>
          <div className="mlb">
            <div className="mfs">
              <Icon name="search" size={15} />
              <input
                type="search"
                data-testid="search-properties"
                placeholder="Find a property"
                aria-label="Find a property"
                value={q}
                onChange={(e) => set(e.target.value)}
              />
            </div>
            {rows.map((p) => (
              <button key={p.id} className="mf" data-testid={"property-" + p.id} onClick={() => select(p.id)}>
                <PropertyBadge {...p} />
                <span>
                  <b>{p.name}</b>
                  <small>
                    {p.city && p.city + " · "}
                    {p.assetCount || p.layerCount ? p.assetCount + " mapped items" : "Not mapped yet"}
                    {!staff && p.work ? " · " + p.work.open + " open work orders" : ""}
                  </small>
                </span>
              </button>
            ))}
            {!rows.length && <p className="mnone">Nothing matches “{q}”</p>}
          </div>
        </aside>
      ) : (
        <button className="mp-show" data-testid="show-all" onClick={() => setLeft(true)}>
          All properties
        </button>
      )}
    </>
  );
}
