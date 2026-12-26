import { useState } from "react";
import type { Map as GL } from "maplibre-gl";
import type { XY } from "../data";
import { lengthFt, squareFeet, nf } from "../geometry";
import { motion as m } from "../motion";
export function Measure({ map }: { map: GL }) {
  const [points, set] = useState<XY[]>([]),
    [finished, end] = useState(false),
    [cursor, aim] = useState<XY>();
  const pixels = points.map((p) => map.project(p));
  const closed = points.length > 3 && points[0] === points.at(-1);
  function add(x: number, y: number, touch = false) {
    if (finished) return;
    const close = points.length >= 3 && Math.hypot(pixels[0].x - x, pixels[0].y - y) < (touch ? 20 : 10);
    const last = pixels.at(-1);
    if (last && Math.hypot(last.x - x, last.y - y) < 2) return;
    set([...points, close ? points[0] : map.unproject([x, y]).toArray()]);
    if (close) end(true);
  }
  const ft = lengthFt(points),
    area = squareFeet(points);
  return (
    <>
      <svg
        className="mp-drawing"
        data-testid="measure-surface"
        tabIndex={0}
        aria-label="Move with arrows, press Space to add a point and Enter to finish"
        onClick={(e) => {
          if (e.detail > 1) return;
          const b = e.currentTarget.getBoundingClientRect();
          add(
            e.clientX - b.left,
            e.clientY - b.top,
            e.nativeEvent instanceof PointerEvent && e.nativeEvent.pointerType === "touch",
          );
        }}
        onDoubleClick={() => {
          if (points.length >= 2) end(true);
        }}
        onKeyDown={(e) => {
          const [x, y] = cursor || [e.currentTarget.clientWidth / 2, e.currentTarget.clientHeight / 2];
          if (e.key === "Enter") {
            if (points.length >= 2) end(true);
          } else if (e.key === " ") {
            add(x, y);
          } else if (e.key.startsWith("Arrow")) {
            const step = e.shiftKey ? 40 : 10;
            aim([
              Math.max(
                0,
                Math.min(
                  e.currentTarget.clientWidth,
                  x + step * Number(e.key === "ArrowRight") - step * Number(e.key === "ArrowLeft"),
                ),
              ),
              Math.max(
                0,
                Math.min(
                  e.currentTarget.clientHeight,
                  y + step * Number(e.key === "ArrowDown") - step * Number(e.key === "ArrowUp"),
                ),
              ),
            ]);
          } else return;
          e.preventDefault();
        }}
      >
        <polyline
          points={pixels.map((p) => `${p.x},${p.y}`).join(" ")}
          stroke="#fde047"
          strokeWidth={m.tools[4]}
          fill="none"
        />
        {pixels.map((p, i) => (
          <circle key={i} cx={p.x} cy={p.y} r={5} fill="white" stroke="#ca8a04" strokeWidth={3} />
        ))}
        {!finished && (
          <circle
            className="mp-aim"
            cx={cursor?.[0] ?? "50%"}
            cy={cursor?.[1] ?? "50%"}
            r={10}
            stroke="white"
            fill="none"
          />
        )}
      </svg>
      <div className="mp-how">
        {finished ? "Measurement finished" : "Choose points or use arrows and Space. Enter finishes."}
      </div>
      <aside className="mp-result" data-testid="measure-result">
        <h3>Measure</h3>
        <strong aria-live="polite">
          {nf(ft)} ft{ft >= 1000 && ` (${(ft / 5280).toFixed(2)} miles)`}
          {closed && (
            <>
              <br />
              {nf(area)} sq ft
              {area >= 21780 && ` (${(area / 43560).toFixed(2)} acres)`}
            </>
          )}
        </strong>
        <p>Measured on the picture. Good for planning, not for a survey.</p>
        <div>
          <button
            data-testid="measure-undo"
            disabled={!points.length}
            onClick={() => {
              set(points.slice(0, -1));
              end(false);
            }}
          >
            Undo last point
          </button>
          <button
            data-testid="measure-reset"
            onClick={() => {
              set([]);
              end(false);
              aim(undefined);
            }}
          >
            Start over
          </button>
          <button
            data-testid="measure-done"
            disabled={finished || points.length < 2}
            onClick={() => end(true)}
          >
            Done
          </button>
        </div>
      </aside>
    </>
  );
}
