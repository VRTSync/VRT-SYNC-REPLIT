import type { Map as GL } from "maplibre-gl";
import { bounds, type XY } from "./data";
import { line, shadow, grow, move } from "./engine";
import { motion as m, ease } from "./motion";
import { storageGet, storageSet } from "../storage";
import { simpleKey } from "./state";
export function trace(lines: XY[][]) {
  let length = 0;
  const paths = lines.map((ps) =>
    ps.slice(1).map(([x, y], i) => {
      const [a, b] = ps[i],
        d = Math.hypot(x - a, y - b),
        start = length;
      length += d;
      return { a, b, x, y, d, start };
    }),
  );
  return (t: number) =>
    paths.map((path, i) => {
      const out = [lines[i][0]];
      for (const { a, b, x, y, d, start } of path) {
        const f = Math.min(1, (t * length - start) / d);
        if (!(f > 0)) break;
        out.push([a + (x - a) * f, b + (y - b) * f]);
      }
      return out;
    });
}
export function opening(
  map: GL,
  ps: XY[],
  lines: XY[][],
  from: boolean,
  left: boolean,
  kind: "street" | "satellite",
  visit: string,
  done: (simple: boolean) => void,
  present = false,
) {
  const {
    center: [x, y],
  } = bounds(ps);
  let frame = 0,
    ended = false;
  const el = map.getContainer(),
    draw = trace(lines),
    duration = present ? m.present[0] : lines.length ? (from ? m.fromAll : m.flight) : m.short,
    at = from || present ? m.fromAllDrawAt : m.drawAt;
  const stage = (s: string) => {
    el.dataset.phase = s;
  };
  stage("hold");
  if (!from)
    map.jumpTo({
      center: [x + m.east, y - m.south],
      zoom: m.start,
      padding: { top: 0, left: 0, right: 0, bottom: 0 },
    });
  function finish(skip = false, simple = false) {
    if (ended) return;
    ended = true;
    cancelAnimationFrame(frame);
    stage("ready");
    line(map, lines);
    grow(map, 1);
    shadow(map, kind, true);
    if (skip) move(map, ps, m.skip, left, false, simple, m.max, true, false, false, present);
    done(simple);
  }
  function skip() {
    finish(true);
  }
  function esc(e: KeyboardEvent) {
    if (e.key === "Escape") skip();
  }
  const start = performance.now();
  let flight = 0,
    last = 0,
    slow = 0,
    total = 0,
    checked = false,
    drawStart = 0,
    growth = 0;
  function tick(now: number) {
    frame = requestAnimationFrame(tick);
    if (now - start < m.hold) return;
    if (!flight) {
      stage("flight");
      flight = last = now;
      move(map, ps, duration, left, false, false, m.max, true, false, false, present);
      return;
    }
    const elapsed = now - flight;
    if (!checked) {
      total++;
      if (now - last > 100) slow++;
      last = now;
      if (elapsed >= 1000) {
        checked = true;
        if (slow > total / 2) {
          const prior = storageGet("mp.slow");
          storageSet("mp.slow", visit);
          if (prior && prior !== visit) {
            storageSet(simpleKey, "1");
            finish(true, true);
            return;
          }
        }
      }
    }
    if (lines.length) {
      if (elapsed < at) return;
      if (!drawStart) {
        if (!map.areTilesLoaded() && elapsed < at + m.tiles) return;
        drawStart = now;
        stage("line");
      }
      if (now - drawStart < m.draw) {
        line(map, draw((now - drawStart) / m.draw));
        return;
      }
    } else if (elapsed < duration) return;
    if (!growth) {
      stage("growth");
      growth = now;
      line(map, lines);
      shadow(map, kind, true);
    }
    const t = Math.min(1, (now - growth) / m.grow);
    grow(map, ease(t));
    if (t === 1) finish();
  }
  frame = requestAnimationFrame(tick);
  document.addEventListener("keydown", esc);
  el.addEventListener("pointerdown", skip, true);
  el.addEventListener("wheel", skip, true);
  return {
    skip,
    cancel() {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", esc);
      el.removeEventListener("pointerdown", skip, true);
      el.removeEventListener("wheel", skip, true);
    },
  };
}
