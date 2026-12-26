import { useEffect, useState, useRef, useMemo } from "react";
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
  const { map, simple, left, setLeft, street, expanded } = common;
  const kind = street ? "street" : "satellite";
  const { data, q, scene, done, work, failed, save, reload } = useData(user.id, id);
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
  const list = useMemo(
    () =>
      work.data?.open.flatMap<Place>((w) => {
        const p = spot(w);
        return p ? [{ p, id: w.id, name: title(w), work: w }] : [];
      }) || [],
    [work.data],
  );
  const ps = scene?.extent.length ? scene.extent : list.map((a) => a.p);
  const right = !!selected;
  const visible = left && (!right || innerWidth >= 1100);
  const focus = selected && scene && data ? target(selected, scene, data.items) : undefined;
  function fit(duration: number = m.whole) {
    if (map) move(map, ps, duration, visible, right, simple, m.max, true);
  }
  function toggle(ids: string[], v: boolean) {
    const next = new Set(on);
    for (const id of ids)
      if (v) next.add(id);
      else next.delete(id);
    setLayers(next);
  }
  function pick(i?: Entry) {
    select(i);
    fill(false);
    address(id, i);
    if (!i || !scene || !data) return;
    if ("title" in i) setPins(true);
    else toggle([data.ids.get(i.id)!], true);
    const { ps, max } = target(i, scene, data.items);
    if (map) move(map, ps, m.pick, left && innerWidth >= 1100, true, simple, max);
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
  // Reapply visibility after draw creates late or retried layers, even when the switch set is unchanged.
  useEffect(() => {
    if (map && data && scene)
      show(map, data, on, border, selected && "props" in selected ? scene.clocks.get(selected.id) || "" : "");
  }, [map, data, scene, on, border, selected]);
  useEffect(() => {
    if (!map || !scene || intro) return;
    line(map, scene.border.lines);
    shadow(map, kind, !!scene.border.holes.length);
    grow(map, 1);
  }, [map, scene, kind, intro]);
  useEffect(() => {
    if (
      !data ||
      !scene ||
      !done ||
      (!map && !unavailable) ||
      (work.isPending && (!ps.length || params.has("wo")))
    )
      return;
    if (!linked.current) {
      linked.current = true;
      const entry =
        data.items.find((i) => i.id === params.get("item")) ||
        work.data?.open.find((w) => w.id === params.get("wo"));
      if (entry) {
        pick(entry);
        if (entry && target(entry, scene, data.items).ps.length) {
          started.current = map || null;
          return;
        }
      } else address(id);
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
      else fit(from ? m.whole : 0);
      return;
    }
    storageSet(key, date());
    running.current = opening(map, ps, scene.border.lines, from, visible, kind, visit, (slow) => {
      start(false);
      setCount(!slow);
      if (slow) animations.change(true);
    });
  }, [data, scene, done, map, unavailable, simple, work.isPending, intro]);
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
  }, [map, selected]);
  useEffect(() => {
    if (!map || intro || !data) return;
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
      const i = at(e);
      leave();
      pickRef.current(i);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") pickRef.current();
    };
    document.addEventListener("keydown", esc);
    map.on("click", click);
    map.on("mousemove", over);
    map.on("mouseout", leave);
    map.on("movestart", leave);
    return () => {
      document.removeEventListener("keydown", esc);
      if (current && map.getStyle()?.layers) leave();
      map.off("click", click);
      map.off("mousemove", over);
      map.off("mouseout", leave);
      map.off("movestart", leave);
    };
  }, [map, data, intro, on]);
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
  if (q.isError) return <Failure retry={q.refetch} />;
  if (!data || !scene) return <Loading />;
  const empty = done && !scene.extent.length && !failed.size;
  const allFailed = done && !!failed.size && !scene.extent.length;
  const edit = data.can.edit ? id : undefined;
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
    if (!ids.length && !list.length) setTab("Find");
    else if (map) move(map, ids.length ? ps : list.map((a) => a.p), m.whole, left, false, simple, m.max, true);
  }
  const resize = (
    <button className="mp-size" data-testid="sheet-size" onClick={() => fill(!full)}>
      {full ? "Half" : "Full"}
    </button>
  );
  return (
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
      {map && pins && !intro && (
        <Markers
          map={map}
          list={list}
          selected={selected?.id}
          select={(i) => pick(work.data?.open.find((w) => w.id === i))}
          left={visible}
          simple={simple}
          dropped={dropped}
        />
      )}
      {map && focus?.anchor && !simple && (
        <Pin map={map} cls="mring" p={focus.anchor}>
          <i />
          <i />
        </Pin>
      )}
      <div
        className="mtip"
        style={{ opacity: hover ? 1 : 0, transform: `translate(${hover?.x || 0}px,${hover?.y || 0}px)` }}
      >
        {hover && (
          <>
            <b>{title(hover.entry)}</b>
            <small>{detail(hover.entry)}</small>
          </>
        )}
      </div>
      <Tools {...common} left={visible} right={right} edit={edit} whole={() => fit()} />
      {visible ? (
        <aside id="mleft" inert={intro && !allFailed}>
          <header>
            <PropertyBadge id={id} name={data.community.name} size={46} />
            <div>
              <b>{data.community.name}</b>
              <small>
                {data.community.city} · {data.items.length} mapped items
              </small>
            </div>
            {resize}
            <button
              aria-label="Hide card"
              data-testid="hide-card"
              onClick={() => {
                setLeft(false);
                fill(false);
              }}
            >
              ×
            </button>
          </header>
          {back && (
            <button data-testid="all-properties" onClick={back}>
              All properties
            </button>
          )}
          <nav>
            {["Overview", "Layers", "Find"].map((t) => (
              <button data-testid={"tab-" + t} key={t} aria-pressed={tab === t} onClick={() => setTab(t)}>
                {t}
              </button>
            ))}
          </nav>
          {empty && <Empty edit={edit} />}
          {!!failed.size && tab !== "Layers" && (
            <button data-testid="failed-layers" onClick={() => setTab("Layers")}>
              Couldn't load {failed.size} {failed.size === 1 ? "layer" : "layers"}. See Layers
            </button>
          )}
          {work.isError && (
            <button data-testid="work-retry" onClick={() => work.refetch()}>
              Couldn't load work orders. Try again
            </button>
          )}
          {tab === "Overview" && (
            <Overview
              {...{ data, pick, only, schedule }}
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
              {...{ data, scene, failed, on, toggle, save, pins, border, simple, change }}
              reduced={animations.reduced}
              retry={reload}
              work={work.data?.open.length || 0}
              noSpot={work.data?.noSpot || 0}
            />
          )}
          {tab === "Find" && <Find entries={[...data.items, ...(work.data?.open || [])]} pick={pick} />}
        </aside>
      ) : !right || innerWidth >= 1100 ? (
        <button className="mp-show" data-testid="show-card" onClick={() => setLeft(true)}>
          {data.community.name}
        </button>
      ) : null}
      {!visible && !right && empty && <Empty edit={edit} />}
      {selected && (
        <aside className="md-p in" aria-live="polite" data-testid="details">
          <header>
            <b>{title(selected)}</b>
            {resize}
            <button data-testid="close-details" aria-label="Close details" onClick={() => pick()}>
              ×
            </button>
          </header>
          <p>{detail(selected)}</p>
          {!focus?.anchor && <p>No spot marked</p>}
          {"props" in selected ? (
            <dl>
              {selected.sqFt != null && (
                <>
                  <dt>Size</dt>
                  <dd>{selected.sqFt.toLocaleString()} sq ft</dd>
                </>
              )}
              {Object.entries(selected.props)
                .filter(([k]) => k !== "sqFt")
                .map(([k, v]) => (
                  <div key={k}>
                    <dt>{k.replace(/([A-Z])/g, " $1")}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
            </dl>
          ) : (
            <p>{selected.locationText}</p>
          )}
        </aside>
      )}
      <div className="mp-sr" role="status">
        {selected ? title(selected) : tab}
      </div>
      <Dock views={["Overview"]} select={setTab} />
    </div>
  );
}
