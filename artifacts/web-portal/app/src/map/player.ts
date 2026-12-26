import { useEffect, useRef, useState } from "react";
import type { XY } from "./data";
import { motion as m } from "./motion";
export function usePlayer(simple: boolean) {
  const [playing, set] = useState(false);
  const current = useRef<AbortController | undefined>(undefined);
  function stop() {
    current.current?.abort();
    current.current = undefined;
    set(false);
  }
  useEffect(() => () => stop(), [simple]);
  function play(
    run: (wait: (ms: number, frame?: (t: number) => void) => Promise<void>) => Promise<void>,
    reset: () => void,
  ) {
    stop();
    const controller = new AbortController();
    current.current = controller;
    set(true);
    const { signal } = controller;
    signal.addEventListener("abort", reset, { once: true });
    function wait(ms: number, frame?: (t: number) => void) {
      return new Promise<void>((resolve, reject) => {
        const start = performance.now();
        let raf = 0;
        function tick(now: number) {
          const t = Math.max(0, Math.min(1, (now - start) / ms));
          frame?.(t);
          if (t < 1) raf = requestAnimationFrame(tick);
        }
        function abort() {
          clearTimeout(timer);
          cancelAnimationFrame(raf);
          reject(signal.reason);
        }
        const timer = setTimeout(() => {
          cancelAnimationFrame(raf);
          signal.removeEventListener("abort", abort);
          frame?.(1);
          resolve();
        }, ms);
        if (signal.aborted) return abort();
        signal.addEventListener("abort", abort, { once: true });
        if (frame) {
          if (simple) frame(1);
          else tick(start);
        }
      });
    }
    void run(wait)
      .catch((e) => {
        if (!signal.aborted) throw e;
      })
      .finally(() => {
        if (current.current === controller) stop();
      });
  }
  return { playing, play, stop };
}
// Multipart paths remain disconnected, including at the transition between parts.
export function route(parts: XY[][]) {
  let length = 0;
  const edges = parts.flatMap((part, i) =>
    part.slice(1).map(([x, y], j) => {
      const [a, b] = part[j];
      const rad = Math.PI / 180;
      const feet =
        ((2 * 6371000) / 0.3048) *
        Math.asin(
          Math.hypot(
            Math.sin(((y - b) * rad) / 2),
            Math.sqrt(Math.cos(y * rad) * Math.cos(b * rad)) * Math.sin(((x - a) * rad) / 2),
          ),
        );
      const start = length;
      length += feet;
      return { i, j, x, y, a, b, start, feet, end: length };
    }),
  );
  const ms = Math.max(m.truck[7], Math.min(m.truck[8], (length / m.truck[6]) * m.truck[5]));
  return {
    ms,
    at(t: number) {
      const d = t * length;
      const e = edges.find((e) => e.end >= d) || edges.at(-1)!;
      const f = e.feet ? (d - e.start) / e.feet : 1;
      const point: XY = [e.a + (e.x - e.a) * f, e.b + (e.y - e.b) * f];
      return { point, parts: [...parts.slice(0, e.i), [...parts[e.i].slice(0, e.j + 1), point]] };
    },
  };
}
