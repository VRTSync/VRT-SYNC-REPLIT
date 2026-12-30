import { water } from "./water";
import type { Feature, Geometry, Position, FeatureCollection } from "geojson";
import type { HubRow } from "../synchub/api";
import type { MapLayerMeta } from "../dashboard/types";
import { color, label, learn, type Kind } from "./kinds";
export type XY = [number, number];
export type Layer = Omit<MapLayerMeta, "communityId">;
type Spot = { lat: number | null; lng: number | null };
export type Item = Spot & {
  id: string;
  missing?: string[];
  named?: boolean;
  name: string;
  type: string;
  layerKey: string;
  subLayerKey: string;
  feature: { layerId: string; index: number } | null;
  props: Record<string, string>;
  sqFt: number | null;
};
export type Work = Spot & {
  assetId?: string | null;
  assetName?: string | null;
  plannedDate?: string | null;
  finishedOn?: string | null;
} & Omit<HubRow, "updatedAt" | "unread" | "reopened">;
export type Inventory = {
  community: { id: string; name: string; city: string };
  openSuggestions?: number | null;
  can: {
    present?: boolean;
    createWork?: boolean;
    suggest?: boolean;
    review?: boolean;
    edit: boolean;
    seeSchedule: boolean;
  };
  layers: Layer[];
  items: Item[];
  types?: Kind[];
};
export function valid(p: unknown): p is XY {
  return (
    Array.isArray(p) &&
    Number.isFinite(p[0]) &&
    Number.isFinite(p[1]) &&
    Math.abs(p[0]) <= 180 &&
    Math.abs(p[1]) <= 90
  );
}
export function spot(i: Spot): XY | undefined {
  const p = [i.lng, i.lat];
  return valid(p) ? p : undefined;
}
const path = (a: unknown): a is XY[] => Array.isArray(a) && a.length >= 2 && a.every(valid);
const ring = (a: unknown) => path(a) && a.length >= 4 && a[0].join() === a.at(-1)!.join();
const polygon = (a: unknown) => Array.isArray(a) && a.length > 0 && a.every(ring);
export function usable(g: Geometry) {
  if (!g || g.type === "GeometryCollection") return false;
  const c = g.coordinates;
  if (!Array.isArray(c) || !c.length) return false;
  switch (g.type) {
    case "Point":
      return valid(c);
    case "MultiPoint":
      return c.every(valid);
    case "LineString":
      return path(c);
    case "MultiLineString":
      return c.every(path);
    case "Polygon":
      return polygon(c);
    case "MultiPolygon":
      return c.every(polygon);
  }
}
/** Shapes from Google Earth carry a height after each longitude and latitude. The map only uses the first two. */
const level = (c: unknown): unknown =>
  !Array.isArray(c) ? c : typeof c[0] === "number" ? c.slice(0, 2) : c.map(level);
export function features(raw: FeatureCollection | Feature) {
  const list = raw?.type === "Feature" ? [raw] : raw?.features;
  if (!Array.isArray(list)) throw Error("Invalid layer");
  return list.map((f) =>
    f?.geometry && "coordinates" in f.geometry
      ? ({ ...f, geometry: { ...f.geometry, coordinates: level(f.geometry.coordinates) } } as Feature)
      : f,
  );
}
export function coords(g: Geometry): XY[] {
  if (g.type === "GeometryCollection") return g.geometries.flatMap(coords);
  const out: XY[] = [];
  const walk = (c: unknown) => {
    if (!Array.isArray(c)) return;
    if (typeof c[0] === "number") out.push([c[0], c[1]]);
    else c.forEach(walk);
  };
  walk(g.coordinates);
  return out;
}
export function bounds(ps: XY[]) {
  let w = Infinity,
    s = Infinity,
    e = -Infinity,
    n = -Infinity;
  for (const [x, y] of ps) {
    w = Math.min(w, x);
    e = Math.max(e, x);
    s = Math.min(s, y);
    n = Math.max(n, y);
  }
  return { w, s, e, n, center: [(w + e) / 2, (s + n) / 2] as XY };
}
export function outline(gs: Geometry[]) {
  const lines: XY[][] = [],
    holes: XY[][] = [];
  function add(r: Position[], poly = false) {
    if (!path(r)) return;
    const [x, y] = r[0],
      [a, b] = r.at(-1)!;
    const rad = Math.PI / 180;
    const d =
      12742000 *
      Math.asin(
        Math.sqrt(
          Math.sin(((b - y) * rad) / 2) ** 2 +
            Math.cos(y * rad) * Math.cos(b * rad) * Math.sin(((a - x) * rad) / 2) ** 2,
        ),
      );
    if (poly || (d <= 15 && r.length >= 3)) {
      const closed = d ? [...r, r[0]] : r;
      if (closed.length >= 4) holes.push(closed);
      lines.push(closed);
    } else lines.push(r);
  }
  for (const g of gs) {
    if (g.type === "Polygon") add(g.coordinates[0], true);
    if (g.type === "MultiPolygon") g.coordinates.forEach((p) => add(p[0], true));
    if (g.type === "LineString") add(g.coordinates);
    if (g.type === "MultiLineString") g.coordinates.forEach((r) => add(r));
  }
  return { lines, holes };
}
/** Flat shapes from the ground up, so a building never hides under the drive beside it. */
const stack = [
  "asphalt",
  "sidewalk",
  "curb",
  "bluegrass_area",
  "native_area",
  "landscape_bed",
  "annual_bed",
  "",
  "court",
  "playground",
  "garage",
  "building",
  "clubhouse",
  "pool",
  "storage_area",
  "snow_area",
  "plow",
  "atv",
  "slicer",
  "hand_shovel",
  "ice_melt",
];
export const rank = (type = "") => stack.indexOf(stack.includes(type) ? type : "");
export const preferred = ["bluegrass_area", "native_area", "landscape_bed", "annual_bed", "tree"];
/** Unit numbers inside a building, as typed: "201-208, 301". */
export function units(i: Item): string[] {
  const list = (i.props.units ?? "").split(/[,;\n]+/).flatMap((part) => {
    const range = part.trim().match(/^(\d{1,5})\s*(?:-|to)\s*(\d{1,5})$/i);
    if (!range) return part.trim() ? [part.trim()] : [];
    const [a, b] = [Number(range[1]), Number(range[2])];
    if (b < a || b - a > 300) return [part.trim()];
    return Array.from({ length: b - a + 1 }, (_, n) => String(a + n).padStart(range[1].length, "0"));
  });
  return [...new Set(list)];
}
export function inventory(data: Inventory) {
  learn(data.types);
  const layers = data.layers.filter((l) => l.isEnabled || data.can.edit);
  const items = data.items.filter((i) =>
    i.feature
      ? layers.some((l) => l.id === i.feature!.layerId)
      : !data.layers.some((l) => !data.can.edit && !l.isEnabled && l.subLayerKey === i.subLayerKey),
  );
  const ids = new Map<string, string>();
  for (const i of items) {
    let l = layers.find((l) =>
      i.feature ? l.id === i.feature.layerId : l.subLayerKey === i.subLayerKey && l.layerKey === i.layerKey,
    );
    if (!l) {
      l = {
        id: "local:" + i.type,
        layerKey: i.layerKey,
        subLayerKey: i.subLayerKey,
        displayName: label(i.type),
        isEnabled: true,
        color: null,
        strokeColor: null,
        strokeWeight: null,
        fillOpacity: null,
      };
      layers.push(l);
    }
    ids.set(i.id, l.id);
  }
  return { ...data, items, layers, ids };
}
export type Data = ReturnType<typeof inventory>;
export function join(data: Data, shapes: Map<string, Feature[]>) {
  const byFeature = new Map(
    data.items.filter((i) => i.feature).map((i) => [`${i.feature!.layerId}:${i.feature!.index}`, i]),
  );
  const drawn = new Set<string>(),
    geometry = new Map<string, Geometry>(),
    edges: Geometry[] = [],
    counts = new Map<string, number>();
  const collections: Record<string, Feature[]> = { areas: [], lines: [], trees: [], points: [] };
  const refs = new Map<string, Item>();
  for (const i of data.items.filter((i) => i.subLayerKey === "controller")) {
    const f = i.feature,
      shape = f && shapes.get(f.layerId)?.[f.index];
    if (shape) {
      const ref = String(
        shape.id != null && shape.id !== ""
          ? shape.id
          : shape.properties?.featureId || shape.properties?.id || "auto_" + f!.index,
      );
      if (!refs.has(ref)) refs.set(ref, i);
    }
  }
  const irrigation = water(data.items, refs),
    { clocks, colors, boxByZone } = irrigation;
  const displayed = new Set<Item[]>();
  function draw(l: Layer, g: Geometry, i?: Item) {
    if (!usable(g)) return;
    if (l.layerKey === "outline") {
      edges.push(g);
      return;
    }
    const t = l.subLayerKey,
      p = i?.props || {};
    const pos = i && spot(i);
    if (pos && g.type.endsWith("Point")) g = { type: "Point", coordinates: pos };
    if (i) {
      drawn.add(i.id);
      geometry.set(i.id, g);
    }
    const source = g.type.endsWith("Polygon")
      ? "areas"
      : g.type.endsWith("LineString")
        ? "lines"
        : t === "tree"
          ? "trees"
          : "points";
    const ck = (i && clocks.get(i.id)) || "";
    const box = i && source === "points" && boxByZone.get(i.id);
    if (box && displayed.has(box)) {
      counts.set(l.id, (counts.get(l.id) || 0) + 1);
      return;
    }
    if (box) displayed.add(box);
    const c = colors.get(ck) || (t === "zone" ? "#999999" : color(t, l.color));
    const text =
      box && box.length > 1
        ? String(box.length)
        : t === "zone"
          ? p.zoneNumber || "?"
          : t === "controller"
            ? p.controllerKey || i?.name[0] || "?"
            : label(t)[0];
    collections[source].push({
      type: "Feature",
      geometry: g,
      properties: {
        id: i?.id || "",
        layer: l.id,
        t,
        c,
        ck,
        text,
        icon: JSON.stringify([t, text, c]),
        area: i?.sqFt ?? Number.MAX_SAFE_INTEGER,
      },
    });
    counts.set(l.id, (counts.get(l.id) || 0) + 1);
  }
  for (const l of data.layers)
    shapes.get(l.id)?.forEach((f, index) => draw(l, f?.geometry, byFeature.get(`${l.id}:${index}`)));
  for (const i of data.items) {
    const pos = spot(i),
      l = data.layers.find((l) => l.id === data.ids.get(i.id));
    if (l && pos && !drawn.has(i.id) && (!i.feature || shapes.has(l.id)))
      draw(l, { type: "Point", coordinates: pos }, i);
  }
  collections.points.sort(
    (a, b) => Number(a.properties!.t === "controller") - Number(b.properties!.t === "controller"),
  );
  const border = outline(edges);
  const extent = border.lines.length
    ? border.lines.flat()
    : Object.values(collections).flatMap((fs) => fs.flatMap((f) => coords(f.geometry)));
  return { collections, geometry, border, extent, counts, clocks, irrigation };
}
export type Scene = ReturnType<typeof join>;
// Older snow imports can have real polygons but no asset IDs. Measure them
// like the API (spherical area, subtract holes), never post them as steps.
export function snowTotals(data: Data, scene: Scene) {
  const totals = new Map<string, { area: number; count: number; unlinked: number }>();
  function add(t: string, area: number, unlinked = false) {
    if (t === "storage_area") return;
    const prev = totals.get(t) || { area: 0, count: 0, unlinked: 0 };
    prev.count++;
    prev.area += area;
    if (unlinked) prev.unlinked++;
    totals.set(t, prev);
  }
  for (const i of data.items) if (i.layerKey === "snow") add(i.subLayerKey, i.sqFt || 0);
  const rad = Math.PI / 180;
  function ringArea(r: Position[]) {
    let sum = 0;
    for (let j = 0; j < r.length - 1; j++)
      sum += (r[(j + 2) % (r.length - 1)][0] - r[j][0]) * rad * Math.sin(r[j + 1][1] * rad);
    return (Math.abs(sum) * 6371008.8 ** 2) / 2;
  }
  for (const f of scene.collections.areas) {
    const p = f.properties!,
      g = f.geometry;
    if (p.id || !data.layers.some((l) => l.id === p.layer && l.layerKey === "snow")) continue;
    const polygons = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
    const sqm = polygons.reduce(
      (sum, poly) => sum + ringArea(poly[0]) - poly.slice(1).reduce((s, h) => s + ringArea(h), 0),
      0,
    );
    add(p.t, Math.round(sqm * 10.7639), true);
  }
  return totals;
}
// Older uploads kept some recorded details on the matched shape only.
// Do not inherit order, permissions or arbitrary import metadata.
export function withDetails(data: Data, shapes: Map<string, Feature[]>): Data {
  const items = data.items.map((i) => {
    const f = i.feature;
    if (!f) return i;
    const p = shapes.get(f.layerId)?.[f.index]?.properties;
    if (!p) return i;
    const keys =
      i.layerKey === "irrigation"
        ? [
            "controllerFeatureRef",
            "controllerColor",
            "controllerKey",
            "valveBoxRef",
            "zoneType",
            "zoneNumber",
          ]
        : i.subLayerKey === "tree"
          ? ["condition", "species", "heightFt", "trunkIn"]
          : i.layerKey === "snow"
            ? ["notes", "note"]
            : [];
    const props = { ...i.props };
    for (const key of keys)
      if (!(key in props) && ["string", "number"].includes(typeof p[key])) props[key] = String(p[key]).trim();
    return { ...i, props };
  });
  return { ...data, items };
}
