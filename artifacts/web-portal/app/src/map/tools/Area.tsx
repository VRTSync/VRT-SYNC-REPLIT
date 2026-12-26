import { useMemo, useDeferredValue, useRef, useState, type PointerEvent } from "react";
import { useLocation } from "wouter";
import type { Map as GL } from "maplibre-gl";
import type { XY, Data, Scene, Work } from "../data";
import type { Entry } from "../state";
import { title } from "../panels/Find";
import { unit, local, distance, contents, nf } from "../geometry";
import { motion as m } from "../motion";
import { areaState } from "./areaState";
export function Area({
  map,
  data,
  scene,
  work,
  pick,
}: {
  map: GL;
  data: Data;
  scene: Scene;
  work: Work[];
  pick: (i: Entry) => void;
}) {
  const [, navigate] = useLocation();
  const [circle, draw] = useState<{ center: XY; r: number }>();
  const drag = useRef<{ id: number; center: XY } | undefined>(undefined);
  const settled = useDeferredValue(circle);
  const result = useMemo(
    () => settled && contents(data, scene, work, settled.center, settled.r),
    [data, scene, work, settled],
  );
  const ring =
    circle && unit.map(([x, y]) => map.project(local(circle.center).world([x * circle.r, y * circle.r])));
  function at(e: PointerEvent<SVGSVGElement>) {
    const b = e.currentTarget.getBoundingClientRect();
    return map.unproject([e.clientX - b.left, e.clientY - b.top]).toArray();
  }
  function resize(e: PointerEvent<SVGSVGElement>) {
    if (e.pointerId !== drag.current?.id) return;
    const center = drag.current.center;
    draw({ center, r: Math.max(10, Math.min(2640, distance(center, at(e)))) });
  }
  const size = circle ? `${nf(circle.r * 2)} ft across` : "";
  return (
    <>
      <svg
        className="mp-drawing"
        data-testid="circle-surface"
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) return;
          const center = circle && (e.target as Element).hasAttribute("data-handle") ? circle.center : at(e);
          drag.current = { id: e.pointerId, center };
          e.currentTarget.setPointerCapture(e.pointerId);
          if (center !== circle?.center)
            draw({
              center,
              r:
                e.pointerType === "touch"
                  ? Math.min(
                      2640,
                      Math.max(
                        10,
                        distance(
                          center,
                          map.unproject([map.project(center).x + 48, map.project(center).y]).toArray(),
                        ),
                      ),
                    )
                  : 10,
            });
        }}
        onPointerMove={resize}
        onLostPointerCapture={() => (drag.current = undefined)}
      >
        {ring && (
          <>
            <polygon
              points={ring.map((p) => `${p.x},${p.y}`).join(" ")}
              fill="#7c3aed"
              fillOpacity={m.tools[0]}
              stroke="white"
              strokeWidth={m.tools[1]}
              strokeDasharray={`${m.tools[2] * 3} ${m.tools[3] * 3}`}
            />
            <circle
              data-testid="circle-handle"
              data-handle=""
              cx={ring[0].x}
              cy={ring[0].y}
              r={10}
              fill="#7c3aed"
              stroke="white"
              strokeWidth={3}
            />
          </>
        )}
      </svg>
      <div className="mp-how">Drag a circle or tap the center and drag the handle.</div>
      <aside className="mp-result" data-testid="circle-result">
        <h3>In this circle</h3>
        <div>
          {[50, 100, 250, 500].map((d) => (
            <button
              key={d}
              data-testid={"circle-" + d}
              onClick={() =>
                draw({
                  center: map
                    .unproject([map.getContainer().clientWidth / 2, map.getContainer().clientHeight / 2])
                    .toArray(),
                  r: d / 2,
                })
              }
            >
              {d} ft
            </button>
          ))}
        </div>
        {result && circle && (
          <>
            <strong>{size}</strong>
            {result.lines.length ? (
              result.lines.map((l) => <p key={l}>{l}</p>)
            ) : (
              <p>Nothing mapped in here. Draw a bigger circle.</p>
            )}
            {data.can.createWork && (
              <button
                className="mp-order"
                disabled={settled !== circle}
                data-testid="area-order"
                onClick={() =>
                  navigate("/synchub?new=service_request", {
                    state: areaState(data.community.id, circle.center, [size, ...result.lines].join("\n")),
                  })
                }
              >
                New work order for this area
              </button>
            )}
            {result.entries.map((i) => (
              <button
                className="mp-row"
                data-testid={"circle-entry-" + i.id}
                key={i.id}
                onClick={() => pick(i)}
              >
                {title(i)}
              </button>
            ))}
          </>
        )}
      </aside>
    </>
  );
}
