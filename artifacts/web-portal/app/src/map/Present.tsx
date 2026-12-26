import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useMapConfig } from "../dashboard/useDashboard";
import { CategoryIcon } from "../synchub/CategoryTile";
import { useEngine } from "./useEngine";
import { draw, show, move, shadow, line, grow } from "./engine";
import { opening } from "./opening";
import { motion as m } from "./motion";
import { defaults } from "./state";
import { storageGet, storageSet } from "../storage";
import type { Data, Scene } from "./data";
import type { Slide } from "./tour";
import { calendar, months } from "./year";
import { treeGroups } from "./trees";
import { YearPins } from "./views/Work";
import { Credit } from "./Tools";
import { Pin } from "./Markers";
export function Present({
  data,
  scene,
  slides,
  street,
  simple,
  visit,
  close,
  slow,
}: {
  data: Data;
  scene: Scene;
  slides: Slide[];
  street: boolean;
  simple: boolean;
  visit: string;
  close: () => void;
  slow: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    [index, set] = useState(0),
    [intro, start] = useState(!simple),
    [month, tick] = useState(0);
  const [hint, suggest] = useState(
    () => innerWidth < 600 && innerWidth < innerHeight && !storageGet("mp.orientation"),
  );
  const kind = street ? "street" : "satellite";
  const { map, container, unavailable } = useEngine(useMapConfig(true).data?.mapboxToken, kind);
  const n = Math.min(index, slides.length - 1),
    s = slides[n];
  const run = useRef<ReturnType<typeof opening> | null>(null);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    if (!hint) return;
    storageSet("mp.orientation", "1");
    const timer = setTimeout(() => suggest(false), 4000);
    return () => clearTimeout(timer);
  }, [hint]);
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (!["ArrowLeft", "ArrowRight", "Escape"].includes(e.key)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.key === "Escape") close();
      else set(Math.max(0, Math.min(slides.length - 1, n + (e.key === "ArrowLeft" ? -1 : 1))));
    }
    document.addEventListener("keydown", keys, true);
    return () => document.removeEventListener("keydown", keys, true);
  });
  useEffect(() => {
    if (!map) return;
    draw(map, scene, data, true);
  }, [map, scene, data]);
  useEffect(() => {
    if (!map) return;
    const group: Record<string, string> = {
      Water: "irrigation",
      Trees: "trees",
      Snow: "snow",
    };
    const layers =
      s.view === "Overview"
        ? defaults(data, scene)
        : new Set(
            data.layers
              .filter((l) =>
                s.view === "Work"
                  ? ["tree", "bluegrass_area"].includes(l.subLayerKey)
                  : l.layerKey === group[s.view] || (s.view === "Trees" && l.subLayerKey === "tree"),
              )
              .map((l) => l.id),
          );
    show(map, data, layers, true, "", s.view, treeGroups(data.items, "Kind").rows);
    const animate = !n && !simple;
    start(animate);
    tick(simple ? calendar().month - 1 : 0);
    if (animate) {
      line(map, []);
      shadow(map, kind, false);
      grow(map, 0);
      run.current = opening(
        map,
        scene.extent,
        scene.border.lines,
        false,
        false,
        kind,
        visit,
        (reduced) => {
          start(false);
          if (reduced) slow();
        },
        true,
      );
    } else {
      line(map, scene.border.lines);
      shadow(map, kind, !!scene.border.holes.length);
      grow(map, 1, s.view === "Trees");
      move(
        map,
        s.point ? [s.point] : scene.extent,
        s.order ? m.present[1] : s.point ? m.present[2] : m.present[0],
        false,
        false,
        simple,
        s.order ? m.tourOrder : s.point ? m.tourTree : m.max,
        !s.point,
        false,
        false,
        true,
      );
    }
    const timer =
      s.records && !simple
        ? setInterval(() => tick((i) => Math.min(i + 1, calendar().month - 1)), m.year[0])
        : undefined;
    return () => {
      clearInterval(timer);
      run.current?.cancel();
      run.current = null;
    };
  }, [map, n, scene, data, simple, kind, visit]);
  return (
    <dialog className="mp-tour" data-testid="tour" ref={dialog} aria-label="Property tour" onCancel={close}>
      <div className="mp-host" ref={container} />
      {unavailable && <p>This browser can't draw the map</p>}
      {map && s.records && <YearPins map={map} records={s.records} month={month} simple={simple} />}
      {map && s.point && s.order && (
        <>
          <Pin map={map} p={s.point} cls="mw0">
            <div className={"mwp on" + (simple ? "" : " dr")} style={{ animationDelay: "0s" }}>
              <i>
                <CategoryIcon category={s.order.category} />
              </i>
              <span>{s.text}</span>
            </div>
          </Pin>
          {!simple && (
            <Pin map={map} p={s.point} cls="mring">
              <i />
              <i />
            </Pin>
          )}
        </>
      )}
      {intro && n === 0 && (
        <div className="mttl">
          <b>{data.community.name}</b>
          <span>{data.community.city}</span>
          <button data-testid="tour-skip" onClick={() => run.current?.skip()}>
            Skip
          </button>
        </div>
      )}
      {hint && <div className="mp-how">Turn sideways for a wider view.</div>}
      <div className="mpres">
        <div className="mpn" aria-label={`${n + 1} of ${slides.length}`}>
          {slides.map((_, i) => (
            <i key={i} className={i <= n ? "on" : ""} />
          ))}
        </div>
        <div key={n} className="mpt" aria-live="polite">
          <h2>{s.title}</h2>
          <p>
            {s.text}
            {s.records && ` · ${months[month]}`}
          </p>
        </div>
        <div className="mpb2">
          {n > 0 && (
            <button data-testid="tour-back" onClick={() => set(n - 1)}>
              Back
            </button>
          )}
          <button
            data-testid="tour-next"
            className="go"
            onClick={() => (n === slides.length - 1 ? close() : set(n + 1))}
          >
            {n === slides.length - 1 ? "Finish" : "Next"}
          </button>
          <button aria-label="Stop presenting" data-testid="tour-close" onClick={close}>
            ×
          </button>
        </div>
      </div>
      <Credit />
    </dialog>
  );
}
