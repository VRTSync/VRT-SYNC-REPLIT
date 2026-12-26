import type { Map as GL } from "maplibre-gl";
import logo from "./mapbox.svg";
import { move } from "./engine";
import { motion } from "./motion";
import { editor } from "./panels/Overview";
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
  full,
}: {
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
      {map && (
        <>
          <button data-testid="basemap" onClick={toggle}>
            {street ? "Satellite" : "Street"}
          </button>
          {children}
          <button data-testid="full" onClick={full} aria-label="Full screen" title="Full screen">
            ⛶
          </button>
          <button data-testid="zoom-in" aria-label="Zoom in" onClick={() => zoom(1)}>
            +
          </button>
          <button data-testid="zoom-out" aria-label="Zoom out" onClick={() => zoom(-1)}>
            −
          </button>
          <button
            data-testid="whole"
            title="Show the whole property"
            aria-label="Show the whole property"
            onClick={whole}
          >
            ◎
          </button>
        </>
      )}
      {edit && (
        <a data-testid="edit-map" href={editor(edit)}>
          Edit map
        </a>
      )}
    </div>
  );
}
// Official logo extracted unchanged from Mapbox GL JS v3.10.0 mapbox-gl.css.
export function Credit() {
  return (
    <footer className="mp-credit">
      <a data-testid="map-logo" href="https://www.mapbox.com/" target="_blank" rel="noreferrer">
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
