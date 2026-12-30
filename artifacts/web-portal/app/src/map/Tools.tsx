import type { Map as GL } from "maplibre-gl";
import logo from "./mapbox.svg";
import { move } from "./engine";
import { motion } from "./motion";
import { editor } from "./panels/Overview";
import { Icon } from "../shell/icons";
import { MapIcon } from "./icons";
export function Tools({
  map,
  toggle,
  street,
  whole,
  work = false,
  edit,
  simple,
  left,
  right,
  children,
  actions,
  present,
  full,
}: {
  actions?: React.ReactNode;
  present?: React.ReactNode;
  children?: React.ReactNode;
  map?: GL;
  toggle: () => void;
  street: boolean;
  whole: () => void;
  work?: boolean;
  edit?: string;
  simple: boolean;
  left: boolean;
  right: boolean;
  full: () => void;
}) {
  function zoom(by: number) {
    if (map)
      move(
        map,
        [map.getCenter().toArray()],
        motion.whole,
        left,
        right,
        simple,
        map.getZoom() + by,
        false,
        map.getMinZoom() < 10,
        work,
      );
  }
  return (
    <div id="mtools">
      {(actions || edit) && (
        <div className="mact">
          {actions}
          {edit && (
            <a data-testid="edit-map" href={editor(edit)}>
              <MapIcon name="edit" size={15} />
              <b>Edit map</b>
            </a>
          )}
          {present}
        </div>
      )}
      {map && (
        <>
          <div className="mrail">
            <button
              data-testid="basemap"
              onClick={toggle}
              title={street ? "Switch to satellite" : "Switch to street map"}
              aria-label={street ? "Switch to satellite" : "Switch to street map"}
            >
              <Icon name="layers" size={18} />
            </button>
            {children}
            <button data-testid="full" onClick={full} aria-label="Full screen" title="Full screen">
              <MapIcon name="expand" />
            </button>
          </div>
          <div className="mrail b">
            <button data-testid="zoom-in" aria-label="Zoom in" title="Zoom in" onClick={() => zoom(1)}>
              <MapIcon name="plus" />
            </button>
            <button data-testid="zoom-out" aria-label="Zoom out" title="Zoom out" onClick={() => zoom(-1)}>
              <MapIcon name="minus" />
            </button>
            <button
              data-testid="whole"
              title="Show the whole property"
              aria-label="Show the whole property"
              onClick={whole}
            >
              <MapIcon name="fit" />
            </button>
          </div>
        </>
      )}
    </div>
  );
}
// Official logo extracted unchanged from Mapbox GL JS v3.10.0 mapbox-gl.css.
export function Credit() {
  return (
    <footer className="mp-credit">
      <a aria-label="Mapbox" data-testid="map-logo" href="https://www.mapbox.com/" target="_blank" rel="noreferrer">
        <img width="88" height="23" src={logo} alt="Mapbox" />
      </a>
      <span>
        <a data-testid="map-credit" href="https://www.mapbox.com/about/maps/">
          © Mapbox
        </a>{" "}
        <a data-testid="osm-credit" href="https://www.openstreetmap.org/copyright/">
          © OpenStreetMap
        </a>{" "}
        © Maxar{" "}
        <a data-testid="map-feedback" href="https://www.mapbox.com/map-feedback/">
          Improve this map
        </a>
      </span>
    </footer>
  );
}
