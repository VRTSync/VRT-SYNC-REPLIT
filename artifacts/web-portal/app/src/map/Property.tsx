import { Area } from "./tools/Area";
import { Measure } from "./tools/Measure";
import { Present } from "./Present";
import { slides } from "./tour";
import "./tools/styles.css";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import type { Work as MapWork } from "./data";
import { useViews } from "./useViews";
import { CategoryIcon } from "../synchub/CategoryTile";
import { group } from "./kinds";
import { ItemPanel } from "./panels/ItemPanel";
import { SuggestPanel, type Mode } from "./panels/SuggestPanel";
import { SuggestionsPanel } from "./panels/SuggestionsPanel";
import type { XY } from "./data";
import "./panels/items.css";
import { Water } from "./views/Water";
import { Trees } from "./views/Trees";
import { Snow } from "./views/Snow";
import { Work, WorkCard, Slider, YearPins } from "./views/Work";
import { Services } from "./views/Services";
import { lazy, Suspense, useEffect, useState, useRef, useMemo } from "react";
import type { Map as GL, MapMouseEvent } from "maplibre-gl";
import type { Common } from "../pages/Map";
import type { MeUser } from "../session";
import type { PropertyScheduleCounts } from "../dashboard/types";
import { storageGet, storageSet, storageRemove } from "../storage";
import { PropertyBadge } from "../ui/PropertyBadge";
import { motion as m } from "./motion";
import { address, useData, simpleKey, useSimple, daily, date, introKey, defaults, type Entry } from "./state";
import { spot } from "./data";
import { draw, feature, grow, hit, move, target, shadow, line, show, clear } from "./engine";
import { Markers, Pin, type Place } from "./Markers";
import { opening } from "./opening";
import { Overview } from "./panels/Overview";
import { Layers } from "./panels/Layers";
import { Find, title, detail } from "./panels/Find";
import { Loading, Failure, Empty } from "./States";
import { Tools } from "./Tools";
import { Dock } from "./Dock";
import { More, PhoneBar, PhoneSheet, summary, usePhone, usePull, Views, type Sheet } from "./Phone";
import { MapIcon } from "./icons";
import { itemCategory, itemColor } from "./panels/Rows";

// Only loaded when someone prints.
const PrintMap = lazy(() => import("./print/PrintMap").then((m) => ({ default: m.PrintMap })));
type Props = {
  common: Common;
  id: string;
  user: MeUser;
  visit: string;
  from: boolean;
  params: URLSearchParams;
  unavailable: boolean;
  animations: ReturnType<typeof useSimple>;
  schedule?: PropertyScheduleCounts;
  back?: () => void;
};
export function Property({
  common,
  id,
  user,
  visit,
  from,
  params,
  unavailable,
  animations,
  schedule,
  back,
}: Props) {
  const { map, simple, setLeft, street, expanded } = common;
  const phone = usePhone();
  const [sheet, setSheet] = useState<Sheet>();
  // On a phone the card is a sheet that stays shut until it is asked for.
  const left = phone ? !!sheet : common.left;
  const kind = street ? "street" : "satellite";
  const source = useData(user.id, id),
    { data, q, scene, done, work, failed, save, reload } = source;
  const v = useViews({ ...common, left }, source, id, user.id),
    { view, playing } = v;
  const [box, setBox] = useState(false);
  const [layers, setLayers] = useState<Set<string>>(),
    [border, setBorder] = useState(true),
    [pins, setPins] = useState(true),
    [tab, setTab] = useState("Overview"),
    [selected, select] = useState<Entry>(),
    [hover, setHover] = useState<{ entry: Entry; x: number; y: number }>(),
    [full, fill] = useState(false),
    [dropped] = useState(() => new Set<string>());
  const key = introKey(user.id, id);
  const [intro, start] = useState(() => daily(params, storageGet(key), simple) && !unavailable);
  const [count, setCount] = useState(false);
  useEffect(() => {
    if (!count) return;
    const timer = setTimeout(() => setCount(false), m.count);
    return () => clearTimeout(timer);
  }, [count]);
  const running = useRef<ReturnType<typeof opening> | null>(null),
    started = useRef<GL | null>(null),
    linked = useRef(false),
    prior = useRef(expanded);
  const on = useMemo(
    () => layers || (data && scene ? defaults(data, scene) : new Set<string>()),
    [layers, data, scene],
  );
  const orderId = params.get("wo");
  const currentOrder =
    orderId &&
    (work.data?.open.find((w) => w.id === orderId) || work.data?.done.find((w) => w.id === orderId));
  // Stay within the map's visibility and year limits, including former contractor exclusions.
  const older = useQuery({
    queryKey: ["map-order", user.id, id, orderId],
    enabled: !!orderId && !!work.data && !currentOrder && !work.data.crewFeaturesOff,
    retry: false,
    staleTime: 0,
    queryFn: async ({ signal }) => {
      const year = Number(date().slice(0, 4));
      for (const y of [year - 1, year - 2]) {
        const response = await api<{ done: MapWork[] }>(
          `/api/synchub/communities/${encodeURIComponent(id)}/map?year=${y}`,
          { signal },
        );
        const match = response.done.find((w) => w.id === orderId);
        if (match) return match;
      }
      return null;
    },
  });
  const list = useMemo(() => {
    const pins = work.data?.open.slice() || [];
    if (selected && "title" in selected && selected.finishedOn && !pins.some((w) => w.id === selected.id))
      pins.push(selected);
    return pins.flatMap<Place>((w) => {
      const p = spot(w);
      return p ? [{ p, id: w.id, name: title(w), work: w }] : [];
    });
  }, [work.data, selected]);
  const ps = scene?.extent.length ? scene.extent : list.map((a) => a.p);
  const [mode, panel] = useState<Mode>();
  const guard = useRef(() => true),
    placing = useRef<((p: XY) => void) | null>(null),
    aside = useRef<HTMLElement>(null);
  const [tool, chooseTool] = useState<"circle" | "measure">();
  const [tour, present] = useState(false);
  const [printing, print] = useState(false);
  function openPrint() {
    if (!guard.current()) return;
    map?.stop();
    v.pause();
    setSheet(undefined);
    print(true);
  }
  const deck = useMemo(
    () => (data && scene && done ? slides(data, scene, work.isError ? undefined : work.data) : []),
    [data, scene, done, work.data, work.isError],
  );
  const showing = tour && deck.length >= 2 && !!map;
  useEffect(() => {
    if (!showing) present(false);
  }, [showing]);
  // A touch drag can suppress the next synthesized click on mobile.
  function tapTool(e: React.TouchEvent<HTMLButtonElement>) {
    e.preventDefault();
    const touch = e.changedTouches[0];
    if (e.currentTarget.contains(document.elementFromPoint(touch.clientX, touch.clientY))) e.currentTarget.click();
  }
  function activate(next: typeof tool) {
    map?.stop();
    if (!guard.current()) return;
    panel(undefined);
    v.pause();
    select(undefined);
    fill(false);
    address(id, undefined, view);
    chooseTool(next === tool ? undefined : next);
  }
  useEffect(() => {
    if (!tool) return;
    const redraw = () => refresh((n) => n + 1);
    map?.on("move", redraw);
    map?.on("resize", redraw);
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopImmediatePropagation();
        chooseTool(undefined);
      }
    };
    document.addEventListener("keydown", esc, true);
    document.querySelector<SVGSVGElement>("[data-testid=measure-surface]")?.focus();
    return () => {
      map?.off("move", redraw);
      map?.off("resize", redraw);
      document.removeEventListener("keydown", esc, true);
    };
  }, [tool, map]);
  const [, refresh] = useState(0);
  const right = !!selected || !!mode;
  const pull = usePull(() => pickRef.current());
  const item = selected && "props" in selected ? data?.items.find((i) => i.id === selected.id) : undefined;
  useEffect(() => {
    if (right) {
      aside.current?.scrollTo(0, 0);
      aside.current?.focus({ preventScroll: true });
    }
  }, [selected?.id, mode]);
  function openPanel(next: Mode) {
    if (!guard.current()) return;
    setSheet(undefined);
    v.pause();
    fill(false);
    panel(next);
    if (next === "review" || next === "mine" || !item) select(undefined);
    const query = new URLSearchParams({ community: id });
    if (next === "review") query.set("suggestions", "1");
    else if (next === "mine") query.set("mine", "1");
    else if (item) query.set("item", item.id);
    history.replaceState(history.state, "", location.pathname + "?" + query);
  }
  function closePanel() {
    panel(undefined);
    select(undefined);
    address(id, undefined, view);
    fill(false);
  }
  const visible = left && (!right || innerWidth >= 1100);
  const focus = selected && scene && data ? target(selected, scene, data.items) : undefined;
  function fit(duration: number = m.whole) {
    if (map) move(map, ps, duration, visible, right, simple, m.max, true, false, view === "Work");
  }
  function openSheet(next?: Sheet) {
    if (!guard.current()) return;
    if (next && next !== "more") setTab(next === "find" ? "Find" : next === "layers" ? "Layers" : view);
    setSheet(next);
    // Keep the property in the part of the map that is still showing.
    if (map && (!next || next === "list"))
      move(map, ps, m.sheet, !!next, false, simple, m.max, true, false, view === "Work");
  }
  // Without a map, the list is all there is.
  useEffect(() => {
    if (phone && unavailable && !sheet && !right) setSheet("list");
  }, [phone, unavailable, sheet, right]);
  useEffect(() => {
    if (!phone) setSheet(undefined);
  }, [phone]);
  function toggle(ids: string[], v: boolean) {
    const next = new Set(on);
    for (const id of ids)
      if (v) next.add(id);
      else next.delete(id);
    setLayers(next);
  }
  function switchView(next: string) {
    if (!data || !scene) return;
    if (!guard.current()) return;
    panel(undefined);
    desired.current = undefined;
    v.reset(next);
    select(undefined);
    setBox(false);
    setTab(next);
    setSheet(undefined);
    if (!phone) setLeft(true);
    fill(false);
    address(id, undefined, next);
    const group: Record<string, string> = {
      Water: "irrigation",
      Trees: "trees",
      Snow: "snow",
    };
    setLayers(
      next === "Overview"
        ? undefined
        : new Set(
            data.layers
              .filter((l) =>
                next === "Work"
                  ? ["bluegrass_area", "tree"].includes(l.subLayerKey)
                  : l.layerKey === group[next] || (next === "Trees" && l.subLayerKey === "tree"),
              )
              .map((l) => l.id),
          ),
    );
    setPins(next === "Overview" || next === "Work");
    if (map) move(map, ps, m.whole, !phone, false, simple, m.max, true, false, next === "Work");
  }
  const desired = useRef(params.get("view")?.toLowerCase());
  useEffect(() => {
    if (!done || !scene || !data || (!map && !unavailable)) return;
    const next = v.views.find((k) => k.toLowerCase() === desired.current);
    if (next) {
      desired.current = undefined;
      if (next !== "Overview" && !params.has("item") && !params.has("wo")) switchView(next);
    } else if (!v.views.includes(view)) switchView("Overview");
  }, [done, scene, map, v.views.join(), view]);
  const [unit, setUnit] = useState<string>();
  function pick(i?: Entry, fromMap = false) {
    chooseTool(undefined);
    if (!guard.current()) return;
    panel(undefined);
    v.pause();
    setBox(!!(fromMap && i && (scene?.irrigation.boxByZone.get(i.id)?.length || 0) > 1));
    if (i && "props" in i) {
      if (i.subLayerKey === "controller" && selected?.id === i.id) {
        select(undefined);
        address(id, undefined, view);

        return;
      }
      if (
        i.subLayerKey === "tree" &&
        v.filter &&
        !v.trees.rows.some(
          (r, n) =>
            (r.key === v.filter || (n >= 10 && v.filter === "Other kinds")) &&
            r.list.some((t) => t.id === i.id),
        )
      )
        v.setFilter("");
    }

    select(i);
    // Tapping something, or nothing, puts the sheet away. The buttons inside it clear the pick first and stay.
    if (i || fromMap) setSheet(undefined);
    fill(false);
    address(id, i, view);
    if (!i || !scene || !data) return;
    if ("title" in i) {
      if (!i.finishedOn) v.setMonth(12);
      setPins(true);
    } else toggle([data.ids.get(i.id)!], true);
    const { ps: points, max } = target(i, scene, data.items);
    if (map)
      move(map, points, m.pick, left && innerWidth >= 1100, true, simple, max, false, false, view === "Work");
  }
  const pickRef = useRef(pick);
  pickRef.current = pick;
  useEffect(() => {
    if (!map) return;
    return () => {
      running.current?.cancel();
      running.current = null;
      started.current = null;
      if (map.getContainer().isConnected && map.getStyle()?.layers) clear(map);
    };
  }, [map]);
  useEffect(() => {
    if (map && scene && data) draw(map, scene, data, intro);
  }, [map, data, scene]);
  const clock = scene?.clocks.get(v.step?.id || selected?.id || "");
  const activeZone =
    v.step?.subLayerKey === "zone"
      ? scene?.collections.points.find((f) =>
          scene.irrigation.boxByZone.get(f.properties!.id)?.includes(v.step!),
        )?.properties!.id || v.step.id
      : undefined;
  // Reapply visibility after draw creates late or retried layers, even when the switch set is unchanged.
  useEffect(() => {
    if (map && data && scene)
      show(map, data, on, border, clock || "", view, v.trees.rows, v.filter, playing, activeZone);
  }, [map, data, scene, on, border, clock, view, v.trees, v.filter, playing, activeZone]);
  useEffect(() => {
    if (!map || !scene || intro) return;
    line(map, scene.border.lines);
    shadow(map, kind, !!scene.border.holes.length);
    grow(map, 1, view === "Trees");
  }, [map, scene, kind, intro, view]);
  useEffect(() => {
    if (
      !data ||
      !scene ||
      !done ||
      (!map && !unavailable) ||
      older.isFetching ||
      (work.isPending && (!ps.length || params.has("wo")))
    )
      return;
    if (!linked.current) {
      linked.current = true;
      const entry =
        data.items.find((i) => i.id === params.get("item")) ||
        currentOrder ||
        (work.data && !work.data.crewFeaturesOff ? older.data : null);
      if (entry) {
        pick(entry);
        if (entry && target(entry, scene, data.items).ps.length) {
          started.current = map || null;
          return;
        }
      } else if (params.has("suggestions") && data.can.review) openPanel("review");
      else if (params.has("mine") && data.can.suggest) openPanel("mine");
      else if (!params.has("view")) address(id);
    }
    if (!map || !ps.length || unavailable || simple) {
      if (intro) {
        running.current?.cancel();
        start(false);
        if (simple && map && ps.length) fit(0);
      }
      if (!map || !ps.length) {
        if (map) map.setMinZoom(m.min);
        return;
      }
    }
    if (started.current === map) return;
    started.current = map;
    if (!intro || simple) {
      if (selected && focus) move(map, focus.ps, 0, visible, true, true, focus.max);
      else if (
        !params.has("view") ||
        (view === "Overview" && params.get("view") === "overview") ||
        !v.views.some((k) => k.toLowerCase() === params.get("view"))
      )
        fit(from ? m.whole : 0);
      return;
    }
    storageSet(key, date());
    running.current = opening(map, ps, scene.border.lines, from, visible, kind, visit, (slow) => {
      start(false);
      setCount(!slow);
      if (slow) animations.change(true);
    });
  }, [data, scene, done, map, unavailable, simple, work.isPending, older.isFetching, intro]);
  useEffect(() => {
    if (prior.current !== expanded) {
      prior.current = expanded;
      map?.resize();
      fit(m.fullscreen);
    }
  }, [expanded]);
  useEffect(() => {
    if (!map || !selected || !("props" in selected)) return;
    feature(map, selected.id, "selected", true);
    return () => {
      if (map.getStyle()?.layers) feature(map, selected.id, "selected", false);
    };
  }, [map, selected, scene]);
  useEffect(() => {
    if (!map || intro || !data || tool || showing) return;
    let current = "";
    const at = (e: MapMouseEvent) => {
      const id = hitId(e);
      return data.items.find((i) => i.id === id);
    };
    function hitId(e: MapMouseEvent) {
      return hit(map!, e.point.x, e.point.y, on);
    }
    const leave = () => {
      if (current) feature(map, current, "hover", false);
      current = "";
      setHover(undefined);
      map.getCanvas().style.cursor = "";
    };
    const over = (e: MapMouseEvent) => {
      const id = hitId(e),
        entry = id && data.items.find((i) => i.id === id);
      if (!entry) {
        if (current) leave();
        return;
      }
      if (current !== id) {
        leave();
        current = entry.id;
        feature(map, current, "hover", true);
        map.getCanvas().style.cursor = "pointer";
      }
      setHover({ entry, x: e.point.x + m.tip[1], y: e.point.y + m.tip[1] });
    };
    const click = (e: MapMouseEvent) => {
      if (placing.current) {
        placing.current(e.lngLat.toArray());
        leave();
        return;
      }
      const i = at(e);
      leave();
      pickRef.current(i, true);
    };

    map.on("click", click);
    map.on("mousemove", over);
    map.on("mouseout", leave);
    map.on("movestart", leave);
    return () => {
      if (current && map.getStyle()?.layers) leave();
      map.off("click", click);
      map.off("mousemove", over);
      map.off("mouseout", leave);
      map.off("movestart", leave);
    };
  }, [map, data, intro, on, tool, showing]);
  useEffect(() => {
    if (!intro || running.current) return;
    function skip() {
      if (running.current) return;
      storageSet(key, date());
      start(false);
    }
    function esc(e: KeyboardEvent) {
      if (e.key === "Escape") skip();
    }
    const el = map?.getContainer();
    el?.addEventListener("pointerdown", skip);
    document.addEventListener("keydown", esc);
    return () => {
      el?.removeEventListener("pointerdown", skip);
      document.removeEventListener("keydown", esc);
    };
  }, [map, intro, key]);
  useEffect(() => {
    if (!sheet || right) return;
    function esc(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopImmediatePropagation();
        setSheet(undefined);
      }
    }
    document.addEventListener("keydown", esc, true);
    return () => document.removeEventListener("keydown", esc, true);
  }, [sheet, right]);
  useEffect(() => {
    if (!right || showing) return;
    function esc(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopImmediatePropagation();
        pickRef.current();
      }
    }
    document.addEventListener("keydown", esc, true);
    return () => document.removeEventListener("keydown", esc, true);
  }, [right, showing]);
  if (q.isError) return <Failure retry={q.refetch} />;
  if (!data || !scene) return <Loading />;
  const empty = done && !scene.extent.length && !failed.size;
  const allFailed = done && !!failed.size && !scene.extent.length;
  const edit = data.can.edit ? id : undefined;
  const printable = done && !failed.size && !!scene.extent.length && !work.isPending;
  function change(k: string, v: boolean) {
    if (k === "pins") setPins(v);
    else if (k === "border") setBorder(v);
    else {
      storageSet(simpleKey, v ? "0" : "1");
      storageRemove("mp.slow");
      animations.change(!v);
    }
  }
  function only(ids: string[]) {
    setLayers(new Set(ids));
    setPins(!ids.length);
    pick();
    if (phone) setSheet(!ids.length && !list.length ? "find" : undefined);
    if (!ids.length && !list.length) setTab("Find");
    else if (map)
      move(map, ids.length ? ps : list.map((a) => a.p), m.whole, left && !phone, false, simple, m.max, true);
  }
  function begin(fn: () => void) {
    if (playing) {
      v.cancel();
      return;
    }
    pick();
    fn();
  }
  const small = phone && right && !mode && !full && !!selected;
  const resize = phone ? null : (
    <button className="mp-size" data-testid="sheet-size" onClick={() => fill(!full)}>
      {full ? "Half" : "Full"}
    </button>
  );
  const body = (
    <>
      {empty && view === "Overview" && <Empty edit={edit} />}
      {!!failed.size && tab !== "Layers" && (
        <button data-testid="failed-layers" onClick={() => (phone ? openSheet("layers") : setTab("Layers"))}>
          Couldn't load {failed.size} {failed.size === 1 ? "layer" : "layers"}. See Layers
        </button>
      )}
      {work.isError && (
        <button data-testid="work-retry" onClick={() => work.refetch()}>
          Couldn't load work orders. Try again
        </button>
      )}
      {v.schedule.isError && data.can.seeSchedule && (
        <button data-testid="retry-services" onClick={() => v.schedule.refetch()}>
          Could not load services. Try again
        </button>
      )}
      {tab === "Water" && (
        <Water
          items={data.items}
          model={scene.irrigation}
          pick={(i) => pick(i)}
          active={clock}
          step={v.step}
          playing={playing}
          play={(steps) => begin(() => v.water(steps))}
        />
      )}
      {tab === "Trees" && (
        <Trees
          model={v.trees}
          by={v.by}
          change={(s) => {
            pick();
            v.setBy(s);
            v.setFilter("");
          }}
          filter={v.filter}
          choose={(s) => {
            pick();
            v.setFilter(s);
          }}
          pick={(i) => pick(i)}
        />
      )}
      {tab === "Snow" && (
        <Snow
          totals={v.totals}
          items={v.snow}
          staff={data.can.edit && !phone}
          community={id}
          pick={(i) => pick(i)}
          reload={q.refetch}
          playing={playing}
          play={() => begin(v.snowPlay)}
          step={v.index}
          canPlay={v.canPlay}
        />
      )}
      {tab === "Services" && (
        <Services
          contracts={v.contracts}
          active={v.active?.id}
          choose={(s) => {
            pick();
            v.choose(s);
          }}
        />
      )}
      {tab === "Work" && work.data && (
        <>
          <Work
            {...work.data}
            off={work.data.crewFeaturesOff}
            company={user.companyName || "your company"}
            pick={(i) => pick(i)}
            records={v.records}
            year={v.year}
            month={v.month}
            changeYear={(y) => {
              pick();
              v.cancel();
              v.setYear(y);
            }}
            years={v.years}
          />
          {v.historical.isError && (
            <button data-testid="retry-visits" onClick={() => v.historical.refetch()}>
              Could not load previous visits. Try again
            </button>
          )}
          {v.previous.isError && (
            <button data-testid="retry-year" onClick={() => v.previous.refetch()}>
              Could not load last year. Try again
            </button>
          )}
        </>
      )}
      {tab === "Overview" && (
        <Overview
          {...{ data, pick, only, schedule }}
          unlinkedSnow={[...v.totals.values()].reduce((a, b) => a + b.unlinked, 0)}
          switchView={switchView}
          views={v.views}
          services={v.contracts.reduce((n, c) => n + c.services.length, 0)}
          animate={count && !simple}
          work={work.data?.open}
          crew={user.role === "contractor"}
          missing={
            done &&
            !scene.border.lines.length &&
            !data.layers.some((l) => failed.has(l.id) && l.layerKey === "outline")
          }
        />
      )}
      {tab === "Layers" && data.layers.some((l) => l.layerKey === "outline" && failed.has(l.id)) && (
        <button data-testid="retry-outline" onClick={reload}>
          Property line: Couldn't load. Try again
        </button>
      )}
      {tab === "Layers" && (
        <Layers
          {...{
            data,
            scene,
            failed,
            on,
            toggle,
            save,
            pins,
            border,
            simple,
            change,
          }}
          reduced={animations.reduced}
          retry={reload}
          work={work.data?.open.length || 0}
          noSpot={work.data?.noSpot || 0}
        />
      )}
      {tab === "Find" && (
        <Find
          suggest={data.can.suggest ? () => openPanel("suggest") : undefined}
          entries={[...data.items, ...(work.data?.open || [])]}
          pick={(i, unit) => {
            setUnit(unit);
            pick(i);
          }}
          tint={(i) => itemColor(i, data, scene)}
        />
      )}
    </>
  );
  return (
    <>
      {printing && (
        <Suspense fallback={null}>
          <PrintMap
            {...{ id, user, data, scene, view, phone }}
            work={work.isError ? undefined : work.data?.open}
            close={() => print(false)}
          />
        </Suspense>
      )}
      {showing && (
        <Present
          {...{ data, scene, street, simple, visit }}
          slides={deck}
          close={() => present(false)}
          slow={() => animations.change(true)}
        />
      )}
      <div className={"mp-ui" + (intro && !allFailed ? " intro" : "") + (full ? " tall" : "")}>
        {intro && !allFailed && (
          <div className="mttl">
            <b>{data.community.name}</b>
            <span>{data.community.city}</span>
            <button
              data-testid="skip"
              onClick={() => {
                if (running.current) running.current.skip();
                else {
                  storageSet(key, date());
                  start(false);
                }
              }}
            >
              Skip
            </button>
          </div>
        )}
        {allFailed && <Failure retry={reload} />}
        {tool &&
          map &&
          (tool === "circle" ? (
            <Area {...{ data, scene, map, pick }} work={work.data?.open || []} />
          ) : (
            <Measure map={map} />
          ))}
        {!tool && map && pins && !intro && v.month === 12 && (
          <Markers
            workView={view === "Work"}
            map={map}
            list={list}
            selected={selected?.id}
            select={(i) => pick(work.data?.open.find((w) => w.id === i))}
            left={visible}
            simple={simple}
            dropped={dropped}
          />
        )}
        {map && v.truck && (
          <Pin map={map} p={v.truck} cls="mtruck">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M2 17V5h13v12H8M15 9h4l3 4v4h-2" />
              <circle cx="6" cy="18" r="2" />
              <circle cx="18" cy="18" r="2" />
            </svg>
          </Pin>
        )}
        {map && v.slider && v.month < 12 && (
          <YearPins map={map} month={v.month} records={v.records} simple={simple} />
        )}
        {map && focus?.anchor && !simple && (
          <Pin map={map} cls="mring" p={focus.anchor}>
            <i />
            <i />
          </Pin>
        )}
        <div
          className="mtip"
          style={{
            opacity: hover ? 1 : 0,
            transform: `translate(${hover?.x || 0}px,${hover?.y || 0}px)`,
          }}
        >
          {hover && (
            <>
              <b>{title(hover.entry)}</b>
              <small>{detail(hover.entry)}</small>
            </>
          )}
        </div>
        {phone && map && !tool && !right && !sheet && !intro && (
          <button
            className="mpfit"
            data-testid="whole"
            aria-label="Show the whole property"
            onClick={() => fit()}
          >
            <MapIcon name="fit" size={20} />
          </button>
        )}
        {(!phone || tool) && (
          <Tools
            work={view === "Work"}
            {...common}
            left={visible}
            right={right}
            edit={tool ? undefined : edit}
            whole={() => fit()}
            actions={
              !tool &&
              !intro && (
                <>
                  {data.can.review && (
                    <button data-testid="map-review" onClick={() => openPanel("review")}>
                      <MapIcon name="flag" size={15} />
                      <b>Suggestions</b>
                      {!!data.openSuggestions && <em>{data.openSuggestions}</em>}
                    </button>
                  )}
                  {data.can.suggest && !data.can.review && (
                    <button data-testid="map-suggest" onClick={() => openPanel("suggest")}>
                      <MapIcon name="flag" size={15} />
                      <b>Suggest a change</b>
                    </button>
                  )}
                  {printable && (
                    <button data-testid="print-map" onTouchEnd={tapTool} onClick={openPrint}>
                      <MapIcon name="print" size={15} />
                      <b>Print</b>
                    </button>
                  )}
                </>
              )
            }
            present={
              !tool &&
              !intro &&
              done &&
              map &&
              deck.length >= 2 && (
                <button
                  className="pr"
                  data-testid="present"
                  onTouchEnd={tapTool}
                  onClick={() => {
                    map?.stop();
                    v.pause();
                    present(true);
                  }}
                >
                  <MapIcon name="present" size={15} />
                  <b>Present</b>
                </button>
              )
            }
          >
            {!intro && done && (
              <>
                <button
                  className="mp-tool"
                  data-testid="circle"
                  onTouchEnd={tapTool}
                  title="What's in this area?"
                  aria-label="What's in this area?"
                  aria-pressed={tool === "circle"}
                  onClick={() => activate("circle")}
                >
                  <MapIcon name="circle" />
                </button>
                <button
                  className="mp-tool"
                  data-testid="measure"
                  onTouchEnd={tapTool}
                  title="Measure"
                  aria-label="Measure"
                  aria-pressed={tool === "measure"}
                  onClick={() => activate("measure")}
                >
                  <MapIcon name="ruler" />
                </button>
                {tool && (
                  <button
                    className="mp-tool"
                    onTouchEnd={tapTool}
                    data-testid="tool-close"
                    title="Stop using this tool"
                    aria-label="Stop using this tool"
                    onClick={() => chooseTool(undefined)}
                  >
                    <MapIcon name="close" />
                  </button>
                )}
              </>
            )}
          </Tools>
        )}
        {!tool && (
          <>
            {phone ? (
              sheet &&
              !right && (
                <PhoneSheet
                  key={sheet}
                  title={
                    sheet === "views"
                      ? "What do you want to see?"
                      : sheet === "list"
                        ? view
                        : sheet === "find"
                          ? "Find"
                          : sheet === "layers"
                            ? "Show or hide"
                            : "More"
                  }
                  close={() => openSheet()}
                >
                  {sheet === "views" ? (
                    <Views views={v.views} active={view} select={switchView} />
                  ) : sheet === "more" ? (
                    <More
                      street={street}
                      toggle={
                        map &&
                        (() => {
                          common.toggle();
                          setSheet(undefined);
                        })
                      }
                      layers={() => openSheet("layers")}
                      suggest={data.can.suggest ? () => openPanel("suggest") : undefined}
                      print={printable ? openPrint : undefined}
                      back={back}
                    />
                  ) : (
                    body
                  )}
                </PhoneSheet>
              )
            ) : visible ? (
              <aside id="mleft" inert={intro && !allFailed}>
                <header>
                  <PropertyBadge id={id} name={data.community.name} size={38} />
                  <div>
                    <b>{data.community.name}</b>
                    <small>
                      {data.community.city && data.community.city + " · "}
                      {data.items.length.toLocaleString("en-US")} mapped items
                    </small>
                  </div>
                  {!right && resize}
                  <button
                    className="mhide"
                    aria-label="Hide this panel"
                    title="Hide this panel"
                    data-testid="hide-card"
                    onClick={() => {
                      setLeft(false);
                      fill(false);
                    }}
                  >
                    <MapIcon name="back" size={16} />
                  </button>
                </header>
                {back && (
                  <button
                    className="mall"
                    data-testid="all-properties"
                    onClick={() => {
                      if (guard.current()) back();
                    }}
                  >
                    <MapIcon name="back" size={13} />
                    All properties
                  </button>
                )}
                <nav className="mtabs">
                  {[view, "Layers", "Find"].map((t) => (
                    <button
                      data-testid={"tab-" + t}
                      key={t}
                      aria-pressed={tab === t}
                      onClick={() => setTab(t)}
                    >
                      {t}
                    </button>
                  ))}
                </nav>
                <div className="mlb">{body}</div>
              </aside>
            ) : !right || innerWidth >= 1100 ? (
              <button className="mp-show" data-testid="show-card" onClick={() => setLeft(true)}>
                {data.community.name}
              </button>
            ) : null}
            {!phone && !visible && !right && empty && <Empty edit={edit} />}
            {right && (
              <aside
                className={"md-p in" + (small ? " pc" : "")}
                aria-labelledby="mi-title"
                data-testid="details"
                ref={aside}
                tabIndex={-1}
              >
                <header {...(phone ? pull : {})}>
                  {item && !mode && (
                    <i
                      className="mic"
                      style={{
                        background: itemColor(item, data, scene),
                      }}
                    >
                      <CategoryIcon category={itemCategory(item)} />
                    </i>
                  )}
                  <div>
                    <h2 id="mi-title">
                      {mode
                        ? mode === "review"
                          ? "Suggestions"
                          : mode === "mine"
                            ? "Map changes"
                            : "Suggest a change"
                        : selected && title(selected)}
                    </h2>
                    {small && !item && selected && (
                      <small>
                        {detail(selected)}
                        {!focus?.anchor && " · No spot marked"}
                      </small>
                    )}
                    {item && <small>{mode ? item.name : detail(item) + " · " + group(item).label}</small>}
                  </div>
                  {resize}
                  <button data-testid="close-details" aria-label="Close details" onClick={() => pick()}>
                    <MapIcon name="close" size={17} />
                  </button>
                </header>
                {small ? (
                  <footer>
                    {item
                      ? data.can.createWork && (
                          <Link
                            className="mi-primary"
                            data-testid="item-new"
                            href={"/synchub?new=service_request&asset=" + encodeURIComponent(item.id)}
                          >
                            New work order here
                          </Link>
                        )
                      : "title" in selected && (
                          <Link
                            className="mi-primary"
                            data-testid="open-work"
                            href={"/synchub/items/" + encodeURIComponent(selected.id)}
                          >
                            Open work order
                          </Link>
                        )}
                    <button data-testid="phone-details" onClick={() => fill(true)}>
                      Details
                    </button>
                  </footer>
                ) : mode === "review" && data.can.review ? (
                  <SuggestionsPanel
                    {...{ data, scene, map, simple, guard }}
                    close={closePanel}
                    work={view === "Work"}
                    left={visible}
                  />
                ) : mode && data.can.suggest ? (
                  <SuggestPanel
                    key={mode}
                    {...{ mode, id, item, map, guard, placing }}
                    origin={focus?.anchor}
                    close={closePanel}
                  />
                ) : item ? (
                  <ItemPanel
                    key={item.id}
                    {...{ data, item, user, scene, box, pick }}
                    find={unit}
                    point={focus?.anchor}
                    suggest={(details) => openPanel(details ? "details" : "suggest")}
                  />
                ) : selected && "title" in selected ? (
                  <>
                    <p>{detail(selected)}</p>
                    {!focus?.anchor && <p>No spot marked</p>}
                    <WorkCard job={selected} items={data.items} pick={(i) => pick(i)} />
                  </>
                ) : (
                  <p>That map item couldn't be found.</p>
                )}
              </aside>
            )}
            <div className="mp-sr" role="status">
              {selected ? title(selected) : tab}
            </div>
            {phone ? (
              !sheet &&
              !right && (
                <PhoneBar
                  view={view}
                  views={v.views.length}
                  line={
                    failed.size
                      ? "Some layers didn't load"
                      : summary(view, data, {
                          work: work.data?.open.length,
                          services: v.contracts.reduce((n, c) => n + c.services.length, 0),
                          filter: v.filter,
                          unlinkedSnow: [...v.totals.values()].reduce((a, b) => a + b.unlinked, 0),
                        })
                  }
                  alert={!!failed.size || work.isError}
                  open={openSheet}
                />
              )
            ) : (
              <Dock
                views={v.views}
                active={view}
                select={switchView}
                slider={
                  v.slider && (
                    <Slider
                      month={v.month}
                      limit={v.limit}
                      playing={playing}
                      year={v.year}
                      play={() => begin(v.yearPlay)}
                      seek={(n) => {
                        pick();
                        v.setMonth(n);
                      }}
                    />
                  )
                }
              />
            )}
          </>
        )}
      </div>
    </>
  );
}
