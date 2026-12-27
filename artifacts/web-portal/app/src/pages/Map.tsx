import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useState, useRef } from "react";
import { useCommunity } from "../community";
import { useMe, isStaff } from "../session";
import { useDashboardProperties, useMapConfig } from "../dashboard/useDashboard";
import { storageGet, storageSet } from "../storage";
import { useEngine } from "../map/useEngine";
import { useSimple, address } from "../map/state";
import { All } from "../map/panels/All";
import { Property } from "../map/Property";
import { Credit } from "../map/Tools";
import { Loading, Failure } from "../map/States";
import "../styles/map.css";
import "../map/views/styles.css";
import "../styles/map-look.css";
export type Common = {
  map: ReturnType<typeof useEngine>["map"];
  simple: boolean;
  left: boolean;
  setLeft: (v: boolean) => void;
  street: boolean;
  toggle: () => void;
  full: () => void;
  expanded: boolean;
};
export default function PropertyMap() {
  const { user } = useMe().data!;
  const c = useCommunity();
  const [params] = useState(() => new URLSearchParams(location.search)),
    [ready, setReady] = useState(false),
    [denied, deny] = useState(false);
  const [visit] = useState(() => String(Date.now()));
  const [left, setLeft] = useState(() => innerWidth >= 1100 || innerWidth < 600);
  const [expanded, expand] = useState(false);
  useEffect(() => {
    const resize = () => setLeft(innerWidth >= 1100 || innerWidth < 600);
    const desktop = matchMedia("(min-width: 1100px)"),
      phone = matchMedia("(max-width: 599px)");
    desktop.addEventListener("change", resize);
    phone.addEventListener("change", resize);
    return () => {
      desktop.removeEventListener("change", resize);
      phone.removeEventListener("change", resize);
    };
  }, []);
  const first = useRef<string | null>(null);
  const from = useRef<string | null>(null);
  const id = c.activeId || (c.communities.length === 1 ? c.communities[0].id : null);
  const token = useMapConfig(true);
  const props = useDashboardProperties(user.id, c.ready);
  const key = "mp.base." + user.id;
  const [street, set] = useState(() => storageGet(key) === "street");
  const { map, container, unavailable, pictures } = useEngine(
    token.data?.mapboxToken,
    street ? "street" : "satellite",
  );
  const animations = useSimple();
  useEffect(() => {
    if (!c.ready || ready) return;
    const wanted = params.get("community");
    const allowed = c.communities.some((a) => a.id === wanted) && (!c.fixedLabel || wanted === id);
    if (wanted && !allowed) deny(true);
    first.current = allowed ? wanted : id;
    if (first.current && first.current !== c.activeId) c.setActive(first.current);
    setReady(true);
  }, [c, id, params, ready]);
  useEffect(() => {
    if (!ready) return;
    if (id !== first.current || denied) {
      params.delete("item");
      params.delete("wo");
      params.delete("view");
      address(id || "");
    }
    if (!id && innerWidth < 600) setLeft(true);
    if (id && c.activeId !== id) c.setActive(id);
  }, [ready, id, params, denied]);
  useEffect(() => {
    if (unavailable) setLeft(true);
  }, [unavailable]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") expand(false);
    };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, []);
  const common = {
    map,
    left,
    setLeft,
    street,
    simple: animations.simple,
    expanded,
    full: () => expand(!expanded),
    toggle: () => {
      storageSet(key, street ? "satellite" : "street");
      set(!street);
    },
  };
  return (
    <section
      aria-label="Property map"
      data-testid="property-map"
      className={"mpg" + (expanded ? " expanded" : "") + (animations.simple ? " simple" : "")}
    >
      <div className="mp-host" ref={container} />
      <div className="mp-alerts" role="status">
        {denied && (
          <button data-testid="deny-property" onClick={() => deny(false)}>
            You don't have access to that property.
          </button>
        )}
        {unavailable ? (
          <p>This browser can't draw the map</p>
        ) : (
          pictures && <p>The satellite picture isn't loading.</p>
        )}
      </div>
      {c.error ? (
        <Failure retry={c.retry} />
      ) : !ready || !c.ready ? (
        <Loading />
      ) : id ? (
        <Property
          key={id}
          {...{ id, user, common, animations, unavailable, visit }}
          params={id === first.current && !denied ? params : new URLSearchParams()}
          from={from.current === id}
          schedule={props.data?.properties.find((p) => p.id === id)?.schedule}
          back={
            c.communities.length > 1
              ? () => {
                  from.current = null;
                  c.setActive(null);
                }
              : undefined
          }
        />
      ) : props.isError ? (
        <Failure retry={props.refetch} />
      ) : props.data ? (
        <All
          common={common}
          properties={props.data.properties}
          staff={isStaff(user.role)}
          select={(i) => {
            from.current = i;
            c.setActive(i);
            setLeft(innerWidth >= 1100 || innerWidth < 600);
          }}
        />
      ) : (
        <Loading />
      )}
      <Credit />
    </section>
  );
}
