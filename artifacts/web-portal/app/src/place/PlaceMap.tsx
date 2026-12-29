import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Feature, Point } from "geojson";
import { basemapStyle, BASEMAP_ATTRIBUTION } from "../map/basemap";
import type { XY } from "../map/data";
import type { Places } from "./usePlaces";

/** Tap items on the property to choose them. Only the kind of thing this work is done on is shown. */
export default function PlaceMap({ places, token, pin, chosen, toggle }: {
  places: Places;
  token: string;
  pin: XY | null;
  chosen: string[];
  toggle: (id: string) => void;
}) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const tap = useRef(toggle);
  tap.current = toggle;
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!el.current) return;
    try {
      const m = new maplibregl.Map({ container: el.current, attributionControl: false, style: basemapStyle(token, "satellite"), dragRotate: false, center: pin ?? [0, 0], zoom: 18 });
      map.current = m;
      if (!pin) {
        const all = places.scene.extent.length ? places.scene.extent : places.items.map((i) => i.point);
        const lb = all.reduce((b, p) => b.extend(p), new maplibregl.LngLatBounds(all[0], all[0]));
        m.fitBounds(lb, { padding: 24, duration: 0 });
      }
      m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
      const shapes: Feature[] = [],
        dots: Feature[] = [];
      for (const i of places.items) {
        if (!i.fits) continue;
        const g = places.scene.geometry.get(i.id),
          properties = { id: i.id, name: i.name };
        if (g && !g.type.endsWith("Point")) shapes.push({ type: "Feature", id: i.id, geometry: g, properties });
        else dots.push({ type: "Feature", id: i.id, geometry: { type: "Point", coordinates: i.point }, properties });
      }
      const on = ["boolean", ["feature-state", "on"], false] as unknown as maplibregl.ExpressionSpecification;
      m.on("load", () => {
        m.addSource("line", { type: "geojson", data: { type: "FeatureCollection", features: places.scene.border.lines.map((l) => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: l } })) } });
        m.addSource("shapes", { type: "geojson", promoteId: "id", data: { type: "FeatureCollection", features: shapes } });
        m.addSource("dots", { type: "geojson", promoteId: "id", data: { type: "FeatureCollection", features: dots } });
        m.addLayer({ id: "line", type: "line", source: "line", paint: { "line-color": "#fff", "line-width": 2.5 } });
        m.addLayer({ id: "shapes", type: "fill", source: "shapes", paint: { "fill-color": ["case", on, "#25C1AC", "#fff"], "fill-opacity": ["case", on, 0.75, 0.28] } });
        m.addLayer({ id: "edges", type: "line", source: "shapes", paint: { "line-color": ["case", on, "#25C1AC", "#fff"], "line-width": ["case", on, 3, 1] } });
        m.addLayer({ id: "dots", type: "circle", source: "dots", paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 15, ["case", on, 7, 4], 19, ["case", on, 14, 10]], "circle-color": ["case", on, "#25C1AC", "#0C1D31"], "circle-stroke-color": "#fff", "circle-stroke-width": ["case", on, 3.5, 2] } });
        setReady(true);
      });
      const pop = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 14, className: "pl-pop" });
      const at = (e: maplibregl.MapMouseEvent) => {
        const r = 12,
          box: [maplibregl.PointLike, maplibregl.PointLike] = [[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]];
        if (!m.getLayer("dots")) return;
        const hits = m.queryRenderedFeatures(box, { layers: ["dots"] });
        const gap = (f: (typeof hits)[number]) => {
          const p = m.project((f.geometry as Point).coordinates as XY);
          return (p.x - e.point.x) ** 2 + (p.y - e.point.y) ** 2;
        };
        return hits.sort((a, b) => gap(a) - gap(b))[0] ?? m.queryRenderedFeatures(e.point, { layers: ["shapes"] })[0];
      };
      m.on("click", (e) => {
        const hit = at(e);
        if (hit) tap.current(String(hit.properties.id));
      });
      m.on("mousemove", (e) => {
        const hit = at(e);
        m.getCanvas().style.cursor = hit ? "pointer" : "";
        if (hit) pop.setLngLat(e.lngLat).setText(String(hit.properties.name)).addTo(m);
        else pop.remove();
      });
      if (pin) new maplibregl.Marker({ color: "#ef4444" }).setLngLat(pin).addTo(m);
      m.getCanvas().dataset.testid = "place-canvas";
      return () => {
        m.remove();
        map.current = null;
      };
    } catch {
      setFailed(true);
    }
  }, [places, token]);
  const last = useRef<string[]>([]);
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    for (const source of ["shapes", "dots"]) {
      for (const id of last.current) m.setFeatureState({ source, id }, { on: false });
      for (const id of chosen) m.setFeatureState({ source, id }, { on: true });
    }
    const added = chosen.find((id) => !last.current.includes(id)),
      point = added && places.byId.get(added)?.point;
    if (point && !m.getBounds().contains(point)) m.easeTo({ center: point, zoom: Math.max(m.getZoom(), 18), duration: 600 });
    last.current = chosen;
  }, [chosen, ready, places]);
  if (failed) return <p className="usr-muted-p">The map can't open here. Search for the item instead.</p>;
  return (
    <div className="pl-map">
      <div ref={el} data-testid="place-map" />
      <small>{BASEMAP_ATTRIBUTION}</small>
    </div>
  );
}
