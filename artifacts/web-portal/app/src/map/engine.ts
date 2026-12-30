import gl, { type Map as GL, type GeoJSONSource, type ExpressionSpecification as Expr } from "maplibre-gl";
import type { Feature, FeatureCollection } from "geojson";
import { motion as m, padding } from "./motion";
import { badge } from "./kinds";
import { bounds, coords, rank, spot, type Item, type Work, type Scene, type Data, type XY } from "./data";
const fc = (features: Feature[] = []): FeatureCollection => ({ type: "FeatureCollection", features });
export function create(el: HTMLElement) {
  const map = new gl.Map({
    container: el,
    style: {
      version: 8,
      sources: {},
      layers: [{ id: "plain", type: "background", paint: { "background-color": "#23303a" } }],
    },
    center: [-104.99, 39.74],
    zoom: m.min,
    minZoom: m.min,
    maxZoom: m.max,
    maxPitch: 0,
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false,
    attributionControl: false,
    fadeDuration: 0,
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  map.getCanvas().setAttribute("aria-label", "Property map. Use Find to choose an item.");
  map.getCanvas().dataset.testid = "map-canvas";
  return map;
}
export function setup(map: GL) {
  for (const id of ["mask", "areas", "lines", "trees", "points", "outline"])
    map.addSource(id, { type: "geojson", data: fc(), promoteId: "id", tolerance: 0 });
  map.addLayer({
    id: "mask",
    source: "mask",
    type: "fill",
    paint: { "fill-color": m.mask, "fill-opacity": 0, "fill-opacity-transition": { duration: m.fade } },
  });
  for (const id of ["coverage", "road"]) map.addSource(id, { type: "geojson", data: fc(), tolerance: 0 });
  map.addLayer({
    id: "road",
    type: "line",
    source: "road",
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": "#fff",
      "line-width": ["interpolate", ["linear"], ["zoom"], ...m.truck.slice(0, 4)] as Expr,
    },
  });
  const c: Expr = ["get", "color"];
  map.addLayer({
    id: "cover-fill",
    source: "coverage",
    type: "fill",
    filter: ["==", ["geometry-type"], "Polygon"],
    paint: { "fill-color": c, "fill-opacity": m.services[1] },
  });
  map.addLayer({
    id: "cover-edge",
    source: "coverage",
    type: "line",
    paint: { "line-color": c, "line-width": m.services[0] },
  });
  map.addLayer({
    id: "cover-point",
    source: "coverage",
    type: "circle",
    filter: ["==", ["geometry-type"], "Point"],
    paint: {
      "circle-color": c,
      "circle-radius": m.services[2],
      "circle-opacity": m.services[3],
      "circle-stroke-width": m.services[4],
      "circle-stroke-color": c,
    },
  });
  for (const id of ["glow", "outline"])
    map.addLayer({
      id,
      source: "outline",
      type: "line",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": id === "glow" ? m.glow : "#fff",
        "line-width": id === "glow" ? m.width : m.line,
        "line-blur": id === "glow" ? m.blur : 0,
        "line-opacity": id === "glow" ? m.alpha : 1,
        "line-opacity-transition": { duration: m.layer },
      },
    });
}
const order = ["areas", "lines", "trees", "points"];
const sel: Expr = ["boolean", ["feature-state", "selected"], false];
const hover: Expr = ["boolean", ["feature-state", "hover"], false];
const radius = (k: number): Expr => [
  "interpolate",
  ["exponential", m.treeBase],
  ["zoom"],
  m.treeMin,
  m.r1 * k,
  m.treeMax,
  m.r2 * k,
];
const treeLayers = new WeakMap<GL, string[]>();
export function grow(map: GL, t: number, trees = false) {
  for (const id of treeLayers.get(map) || []) {
    map.setPaintProperty(id, "circle-radius", radius(t * (trees ? m.trees : m.k)));
    map.setPaintProperty(id, "circle-stroke-width", (trees ? m.treesStroke : m.stroke) * t);
  }
}
/** Layers load one at a time, so each one is placed under the first that should cover it. */
function above(map: GL, source: string, mine: number, height: (id: string) => number) {
  return map
    .getStyle()
    .layers.find(
      (l) =>
        l.id.startsWith(source + ":") && height(l.id.slice(source.length + 1).replace(/-fill$/, "")) > mine,
    )?.id;
}
export function draw(map: GL, scene: Scene, data: Data, initial: boolean) {
  const kinds = new Map(data.layers.map((l) => [l.id, rank(l.subLayerKey)]));
  const height = (id: string) => kinds.get(id) ?? 0;
  for (const source of order) {
    const fs = scene.collections[source];
    if (source === "points") badges.set(map, fs);
    const first =
      map.getStyle().layers.find((l) => order.indexOf(l.id.split(":")[0]) > order.indexOf(source))?.id ||
      "road";
    if (source === "points")
      for (const { properties: p } of fs)
        if (p && !map.hasImage(p.icon))
          map.addImage(p.icon, badge(p.t, p.text, p.c), {
            pixelRatio:
              p.t === "controller" ? m.controllerRatio : p.t === "zone" ? m.zoneRatio : m.otherRatio,
          });
    for (const id of new Set(fs.map((f) => String(f.properties!.layer)))) {
      const tag = source + ":" + id;
      if (map.getLayer(tag)) continue;
      const filter: Expr = ["==", ["get", "layer"], id];
      const transition = { duration: m.layer };
      const before =
        source === "points" && data.layers.find((l) => l.id === id)?.subLayerKey !== "controller"
          ? data.layers
              .map((l) => (l.subLayerKey === "controller" ? "points:" + l.id : ""))
              .find((k) => k && map.getLayer(k)) || first
          : source === "areas" || source === "lines"
            ? above(map, source, height(id), height) || first
            : first;
      if (source === "areas")
        map.addLayer(
          {
            id: tag + "-fill",
            source,
            filter,
            type: "fill",
            paint: { "fill-color": ["get", "c"], "fill-opacity": 0, "fill-opacity-transition": transition },
          },
          before,
        );
      if (source === "trees")
        map.addLayer(
          {
            id: tag,
            source,
            filter,
            type: "circle",
            paint: {
              "circle-radius": radius(initial ? 0 : m.k),
              "circle-radius-transition": { duration: 0 },
              "circle-stroke-width": initial ? 0 : m.stroke,
              "circle-stroke-width-transition": { duration: 0 },
              "circle-color": ["case", sel, "#fff", m.green],
              "circle-stroke-color": "#fff",
              "circle-opacity": 0,
              "circle-stroke-opacity": 0,
              "circle-opacity-transition": transition,
              "circle-stroke-opacity-transition": transition,
            },
          },
          before,
        );
      else if (source === "points")
        map.addLayer(
          {
            id: tag,
            source,
            filter,
            type: "symbol",
            layout: {
              "icon-image": ["get", "icon"],
              "icon-allow-overlap": true,
              "icon-size": ["interpolate", ["linear"], ["zoom"], m.zoom, m.scale, m.full, 1],
            },
            paint: { "icon-opacity": 0, "icon-opacity-transition": transition },
          },
          before,
        );
      else
        map.addLayer(
          {
            id: tag,
            source,
            filter,
            type: "line",
            paint: {
              "line-color": ["case", sel, "#fff", ["get", "c"]],
              "line-width": ["case", sel, m.selected, hover, m.hover, m.edge],
              "line-opacity": 0,
              "line-opacity-transition": transition,
            },
          },
          before,
        );
    }
    map.getSource<GeoJSONSource>(source)!.setData(fc(fs));
  }
  treeLayers.set(
    map,
    map
      .getStyle()
      .layers.map((l) => l.id)
      .filter((id) => id.startsWith("trees:")),
  );
  const holes = scene.border.holes;
  map.getSource<GeoJSONSource>("mask")!.setData(
    fc(
      holes.length
        ? [
            {
              type: "Feature",
              properties: {},
              geometry: {
                type: "Polygon",
                coordinates: [
                  [
                    [-180, -85.051129],
                    [180, -85.051129],
                    [180, 85.051129],
                    [-180, 85.051129],
                    [-180, -85.051129],
                  ],
                  ...holes,
                ],
              },
            },
          ]
        : [],
    ),
  );
}
export function line(map: GL, lines: XY[][]) {
  map.getSource<GeoJSONSource>("outline")!.setData(
    fc(
      lines
        .filter((l) => l.length > 1)
        .map((coordinates) => ({
          type: "Feature",
          properties: {},
          geometry: { type: "LineString", coordinates },
        })),
    ),
  );
}
export function shadow(map: GL, kind: "street" | "satellite", on: boolean) {
  map.setPaintProperty(
    "mask",
    "fill-opacity",
    on ? ["interpolate", ["linear"], ["zoom"], m.low, 0, m.high, m[kind]] : 0,
  );
}
export function clear(map: GL) {
  treeLayers.delete(map);
  badges.delete(map);
  map.stop();
  for (const l of map.getStyle().layers) if (order.includes(l.id.split(":")[0])) map.removeLayer(l.id);
  for (const id of [...order, "mask", "outline", "road", "coverage"]) {
    map.removeFeatureState({ source: id });
    map.getSource<GeoJSONSource>(id)!.setData(fc());
  }
  shadow(map, "satellite", false);
  for (const id of map.listImages()) if (id.startsWith("[")) map.removeImage(id);
}
export function show(
  map: GL,
  d: Data,
  on: Set<string>,
  border: boolean,
  clock: string,
  view = "Overview",
  trees: { key: string; list: Item[]; color: string }[] = [],
  filter = "",
  route = false,
  zone?: string,
) {
  for (const layer of d.layers) {
    const id = layer.id,
      v = Number(on.has(id));
    for (const source of order) {
      const tag = source + ":" + id;
      if (!map.getLayer(tag)) continue;
      const dim = v && clock && ["controller", "zone"].includes(layer.subLayerKey);
      const active: Expr =
        zone && layer.subLayerKey === "zone" ? ["==", ["get", "id"], zone] : ["==", ["get", "ck"], clock];
      const opacity = (normal: number) => (dim ? ["case", active, normal, normal * m.dim] : v * normal);
      if (source === "areas") {
        const fill =
          view === "Snow" && layer.subLayerKey === "hand_shovel"
            ? m.shovel
            : view === "Snow" && layer.subLayerKey === "plow"
              ? route
                ? m.route
                : m.plow
              : ["Overview", "Community", "Work"].includes(view)
                ? ["landscape_bed", "annual_bed"].includes(layer.subLayerKey)
                  ? m.bed
                  : ["buildings", "amenities", "site"].includes(layer.layerKey)
                    ? m.solid
                    : m.area
                : m.other;
        map.setPaintProperty(tag + "-fill", "fill-opacity", opacity(fill));
        // The default gray for plow areas can't be seen on asphalt, so Snow always draws them blue.
        if (layer.subLayerKey === "plow") {
          const c: Expr | string = view === "Snow" ? m.plowColor : ["get", "c"];
          map.setPaintProperty(tag + "-fill", "fill-color", c);
          map.setPaintProperty(tag, "line-color", ["case", sel, "#fff", c]);
        }
      }
      if (source === "trees") {
        const byKind = view === "Trees";
        const matches = trees.filter(
          (r, i) => !filter || r.key === filter || (filter === "Other kinds" && i >= 10),
        );
        map.setFilter(tag, [
          "all",
          ["==", ["get", "layer"], id],
          byKind && filter
            ? ["in", ["get", "id"], ["literal", matches.flatMap((r) => r.list.map((i) => i.id))]]
            : true,
        ]);
        const colors = Object.fromEntries(trees.flatMap((r) => r.list.map((i) => [i.id, r.color])));
        map.setPaintProperty(tag, "circle-color", [
          "case",
          sel,
          "#fff",
          byKind ? ["coalesce", ["get", ["get", "id"], ["literal", colors]], m.species[10]] : m.green,
        ]);
        map.setPaintProperty(tag, "circle-stroke-opacity", v);
        map.setPaintProperty(tag, "circle-opacity", v * m.treeOpacity);
        continue;
      }
      const type = source === "points" ? "icon" : "line";
      map.setPaintProperty(tag, type + "-opacity-transition", { duration: dim ? m.dimTime : m.layer });
      map.setPaintProperty(tag, type + "-opacity", opacity(1));
    }
  }
  map.setPaintProperty("glow", "line-opacity", border ? m.alpha : 0);
  map.setPaintProperty("outline", "line-opacity", Number(border));
}
export function feature(map: GL, id: string, key: string, value: boolean) {
  if (id) for (const source of order) map.setFeatureState({ source, id }, { [key]: value });
}
const badges = new WeakMap<GL, Feature[]>();
const ratio: Record<string, number> = { controller: m.controllerRatio, zone: m.zoneRatio };
// Badges are found by distance. Asking MapLibre 5.24 about a symbol layer can throw "Out of bounds"
// after its source has been redrawn, and that error loses every other layer in the same question.
function badgeAt(map: GL, x: number, y: number, on: Set<string>) {
  const t = Math.min(1, Math.max(0, (map.getZoom() - m.zoom) / (m.full - m.zoom)));
  const scale = m.scale + (1 - m.scale) * t;
  let best: string | undefined,
    score = Infinity;
  for (const f of badges.get(map) || []) {
    const p = f.properties!;
    if (!on.has(p.layer) || f.geometry.type !== "Point") continue;
    const q = map.project(f.geometry.coordinates as XY);
    const d = Math.hypot(q.x - x, q.y - y);
    if (d > (m.disk / (ratio[p.t] || m.otherRatio) / 2) * scale + m.hit) continue;
    // A controller is drawn over its zones.
    const rank = d + (p.t === "controller" ? 0 : 1000);
    if (rank < score) {
      score = rank;
      best = p.id;
    }
  }
  return best;
}
export function hit(map: GL, x: number, y: number, on: Set<string>) {
  const badge = badgeAt(map, x, y, on);
  if (badge) return badge;
  const h = m.hit;
  const layers = map
    .getStyle()
    .layers.filter((l) => l.type !== "symbol" && order.includes(l.id.split(":")[0]))
    .map((l) => l.id);
  if (!layers.length) return;
  return map
    .queryRenderedFeatures(
      [
        [x - h, y - h],
        [x + h, y + h],
      ],
      { layers },
    )
    .filter((f) => f.properties.id && on.has(f.properties.layer))
    .sort(
      (a, b) =>
        order.indexOf(b.source) - order.indexOf(a.source) ||
        (a.properties.area ?? Infinity) - (b.properties.area ?? Infinity),
    )[0]?.properties.id as string | undefined;
}
export function target(item: Item | Work, scene: Scene, items: Item[]) {
  const g = "props" in item && scene.geometry.get(item.id);
  let ps = g ? coords(g) : [];
  const p = spot(item);
  if (!ps.length && p) ps = [p];
  let max: number = m.point;
  if ("props" in item) {
    if (item.subLayerKey === "controller") {
      max = m.controller;
      const key = scene.clocks.get(item.id);
      for (const z of items)
        if (z.subLayerKey === "zone" && key && scene.clocks.get(z.id) === key) {
          const point = spot(z);
          if (scene.geometry.has(z.id)) ps.push(...coords(scene.geometry.get(z.id)!));
          else if (point) ps.push(point);
        }
    } else if (g && g.type.endsWith("Polygon")) max = (item.sqFt || 0) > m.threshold ? m.large : m.small;
  }
  return { ps, max, anchor: g ? bounds(coords(g)).center : p };
}
export function move(
  map: GL,
  ps: XY[],
  duration: number,
  left: boolean,
  right: boolean,
  simple: boolean,
  max: number = m.max,
  whole = false,
  all = false,
  work = false,
  present = false,
) {
  ps = ps.filter((p) => p.every(Number.isFinite));
  if (!ps.length) return;
  const el = map.getContainer(),
    pad = padding(innerWidth < 600, left, right, work, present, el.clientHeight);
  const { w, e, n, s, center } = bounds(ps);
  const project = (lat: number) => gl.MercatorCoordinate.fromLngLat([0, lat]).y;
  const width = Math.max(
      1,
      el.clientWidth - pad.left - pad.right - (all ? Math.min(210, el.clientWidth * 0.45) : 0),
    ),
    height = Math.max(
      1,
      el.clientHeight -
        pad.top -
        pad.bottom -
        (all ? Math.min(160, (el.clientHeight - pad.top - pad.bottom) * 0.6) : 0),
    );
  const span = Math.max(
    (((e - w) / 360) * (whole ? 1 + m.padX : 1)) / width,
    ((project(s) - project(n)) * (whole ? 1 + m.padY : 1)) / height,
  );
  const zoom = Math.min(max, span ? Math.log2(1 / (512 * span)) : whole ? m.point : max);
  const min = all ? Math.max(0, Math.min(m.min, zoom)) : m.min;
  map.stop();
  if (min < map.getMinZoom()) map.setMinZoom(min);
  const opts = { center, zoom: Math.max(min, zoom), padding: pad, pitch: m.pitch, bearing: m.bearing };
  if (simple || !duration) map.jumpTo(opts);
  else map.flyTo({ ...opts, curve: m.curve, essential: m.essential, duration });
  if (map.getMinZoom() !== min && (!duration || simple)) map.setMinZoom(min);
  else if (map.getMinZoom() !== min)
    map.once("moveend", () => {
      if (map.getZoom() >= min) map.setMinZoom(min);
    });
}
export function coverage(map: GL, scene: Scene, colors: Map<string, string>) {
  const features: Feature[] = [];
  for (const [id, color] of colors) {
    const geometry = scene.geometry.get(id);
    if (geometry) features.push({ type: "Feature", geometry, properties: { color } });
  }
  map.getSource<GeoJSONSource>("coverage")?.setData(fc(features));
}
export function road(map: GL, parts: XY[][]) {
  map.getSource<GeoJSONSource>("road")?.setData(
    fc(
      parts.map((coordinates) => ({
        type: "Feature",
        geometry: { type: "LineString", coordinates },
        properties: {},
      })),
    ),
  );
}
