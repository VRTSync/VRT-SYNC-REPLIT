import { useRef, useSyncExternalStore, type ReactNode } from "react";
import { Icon } from "../shell/icons";
import { CategoryIcon } from "../synchub/CategoryTile";
import { MapIcon } from "./icons";
import { tiles } from "./state";
import { layerName } from "./kinds";
import type { Data } from "./data";

/** The Map in a phone browser: one bar, and everything else only when it is asked for. */
export type Sheet = "views" | "list" | "find" | "layers" | "more";

const query = () => matchMedia("(max-width: 599px)");
export function usePhone() {
  return useSyncExternalStore(
    (change) => {
      const media = query();
      media.addEventListener("change", change);
      return () => media.removeEventListener("change", change);
    },
    () => query().matches,
  );
}

export function ViewIcon({ view, size = 19 }: { view: string; size?: number }) {
  return ["Irrigation", "Snow", "Trees"].includes(view) ? (
    <CategoryIcon category={view === "Irrigation" ? "irrigation" : view === "Trees" ? "tree" : "snow"} />
  ) : (
    <Icon name={view === "Work" ? "file" : view === "Overview" ? "home" : "leaf"} size={size} />
  );
}

const say = (n: number, one: string, many = one + "s") =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
/** One plain line about the view, or nothing when there is nothing true to say. */
export function summary(
  view: string,
  data: Data,
  more: { work?: number; filter: string; unlinkedSnow: number },
): string {
  const count = (key: string) => data.items.filter((i) => i.subLayerKey === key).length;
  const area = (key: string) => {
    const found = tiles(data, more.unlinkedSnow).find((t) => t.key === key);
    return found && /sq ft/i.test(found.name) ? found.value : 0;
  };
  const list = (...parts: (string | false | 0)[]) => parts.filter(Boolean).join(", ");
  switch (view) {
    case "Irrigation": {
      const c = count("controller"),
        z = count("zone");
      return list(z && say(z, "zone"), !z && c && say(c, "controller"));
    }
    case "Community": {
      const lawn = area("bluegrass_area");
      return more.filter
        ? "Only " + layerName(more.filter).toLowerCase()
        : lawn
          ? Math.round(lawn).toLocaleString("en-US") + " sq ft of lawn"
          : "";
    }
    case "Trees":
      return more.filter ? "Only " + more.filter : say(count("tree"), "tree");
    case "Snow": {
      const n = data.items.filter((i) => i.layerKey === "snow").length;
      return n ? say(n, "snow area") : "";
    }
    case "Work":
      return more.work == null ? "" : more.work ? say(more.work, "open work order") : "No open work orders";
    default: {
      const lawn = area("bluegrass_area"),
        t = count("tree");
      return (
        (lawn && Math.round(lawn).toLocaleString("en-US") + " sq ft of lawn") ||
        (t && say(t, "tree")) ||
        (data.items.length ? say(data.items.length, "mapped item") : "Nothing mapped yet")
      );
    }
  }
}

export function PhoneBar({
  view,
  line,
  views,
  alert,
  open,
}: {
  view: string;
  line: string;
  views: number;
  alert: boolean;
  open: (s: Sheet) => void;
}) {
  const name = (
    <>
      <i>
        <ViewIcon view={view} />
      </i>
      <span>
        <b>{view}</b>
        {line && <small>{line}</small>}
      </span>
    </>
  );
  return (
    <div id="mdockw">
      <nav className="mpbar" aria-label="Map">
        {views > 1 ? (
          <button
            className="v"
            data-testid="phone-views"
            aria-label={`${view}. Change what the map shows`}
            onClick={() => open("views")}
          >
            {name}
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M6 15l6-6 6 6" />
            </svg>
          </button>
        ) : (
          <div className="v">{name}</div>
        )}
        <button
          data-testid="phone-list"
          aria-label={alert ? "Open the list. Something didn't load" : "Open the list"}
          onClick={() => open("list")}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
          </svg>
          {alert && <em />}
        </button>
        <button data-testid="phone-find" aria-label="Find" onClick={() => open("find")}>
          <Icon name="search" size={19} />
        </button>
        <button data-testid="phone-more" aria-label="More" onClick={() => open("more")}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <circle cx="5" cy="12" r="1.9" />
            <circle cx="12" cy="12" r="1.9" />
            <circle cx="19" cy="12" r="1.9" />
          </svg>
        </button>
      </nav>
    </div>
  );
}

/** Pulling the top of a sheet down closes it. */
export function usePull(close: () => void) {
  const from = useRef(0);
  return {
    onTouchStart: (e: React.TouchEvent) => {
      from.current = e.touches[0].clientY;
    },
    onTouchEnd: (e: React.TouchEvent) => {
      if (e.changedTouches[0].clientY - from.current > 45) close();
    },
  };
}
export function PhoneSheet({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const pull = usePull(close);
  return (
    <aside id="mleft" className="mpsheet" role="dialog" aria-label={title} data-testid="phone-sheet">
      <header {...pull}>
        <i className="g" aria-hidden="true" />
        <h2>{title}</h2>
        <button data-testid="phone-close" aria-label="Close" onClick={close}>
          <MapIcon name="close" size={17} />
        </button>
      </header>
      <div className="mlb">{children}</div>
    </aside>
  );
}
export function Views({
  views,
  active,
  select,
}: {
  views: string[];
  active: string;
  select: (v: string) => void;
}) {
  return (
    <div className="mpviews">
      {views.map((v) => (
        <button key={v} data-testid={"view-" + v} aria-pressed={v === active} onClick={() => select(v)}>
          <ViewIcon view={v} size={24} />
          <b>{v}</b>
        </button>
      ))}
    </div>
  );
}
export function More({
  street,
  toggle,
  layers,
  suggest,
  print,
  back,
}: {
  street: boolean;
  toggle?: () => void;
  layers: () => void;
  suggest?: () => void;
  print?: () => void;
  back?: () => void;
}) {
  return (
    <div className="mpmore">
      {toggle && (
        <button data-testid="basemap" onClick={toggle}>
          <Icon name="layers" size={18} />
          {street ? "Satellite" : "Street map"}
        </button>
      )}
      <button data-testid="phone-layers" onClick={layers}>
        <MapIcon name="circle" />
        Show or hide layers
      </button>
      {suggest && (
        <button data-testid="map-suggest" onClick={suggest}>
          <MapIcon name="flag" />
          Suggest a change
        </button>
      )}
      {print && (
        <button data-testid="print-map" onClick={print}>
          <MapIcon name="print" />
          Print map
        </button>
      )}
      {back && (
        <button data-testid="all-properties" onClick={back}>
          <MapIcon name="back" />
          All properties
        </button>
      )}
    </div>
  );
}
