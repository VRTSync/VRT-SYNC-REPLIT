import type { Geometry, Position } from "geojson";
import { coords, spot, type Data, type Scene, type Work, type XY } from "./data";
const rad = Math.PI / 180,
  scale = (6371008.8 * rad) / 0.3048;
export function local([lng, lat]: XY) {
  const x = scale * Math.cos(lat * rad);
  return {
    feet: ([a, b]: Position): XY => [(a - lng) * x, (b - lat) * scale],
    world: ([a, b]: XY): XY => [lng + a / x, lat + b / scale],
  };
}
export function distance(a: XY, b: XY) {
  return scale * Math.hypot((a[0] - b[0]) * Math.cos(((a[1] + b[1]) * rad) / 2), a[1] - b[1]);
}
export function lengthFt(ps: XY[]) {
  return ps.slice(1).reduce((n, p, i) => n + distance(ps[i], p), 0);
}
function area(ps: XY[]) {
  let sum = 0;
  let a = ps.at(-1)!;
  for (const b of ps) {
    sum += a[0] * b[1] - a[1] * b[0];
    a = b;
  }
  return Math.abs(sum) / 2;
}
export function squareFeet(ps: XY[]) {
  return ps.length < 3 ? 0 : area(ps.map(local(ps[0]).feet));
}
export const unit = Array.from(
  { length: 64 },
  (_, i): XY => [Math.cos((i * Math.PI) / 32), Math.sin((i * Math.PI) / 32)],
);
const normals = unit.map(([x, y], i) => {
  const [u, v] = unit[(i + 1) % 64];
  return [(x + u) / 2, (y + v) / 2];
});
// Sutherland-Hodgman against each half-plane. Signed cross products cancel
// the retraced edges of a concave ring split into multiple pieces.
function clip(ring: XY[], r: number) {
  let inside = true,
    minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  const limit = r * Math.cos(Math.PI / 64) ** 2;
  for (const [x, y] of ring) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
    if (x * x + y * y > r * limit) inside = false;
  }
  if (minX > r || maxX < -r || minY > r || maxY < -r) return 0;
  if (!inside)
    for (const [x, y] of normals) {
      if (ring.length < 3) return 0;
      const out: XY[] = [];
      let a = ring[ring.length - 1],
        da = x * a[0] + y * a[1] - limit;
      for (const b of ring) {
        const db = x * b[0] + y * b[1] - limit;
        if (da > 0 !== db > 0) {
          const t = da / (da - db);
          out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
        }
        if (db <= 0) out.push(b);
        a = b;
        da = db;
      }
      ring = out;
    }
  return area(ring);
}
export function clipped(g: Geometry, c: XY, r: number) {
  const { feet } = local(c);
  const polygons = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
  const total = polygons.reduce(
    (s, p) =>
      s +
      Math.max(
        0,
        p.reduce((a, ring, i) => a + (i ? -1 : 1) * clip(ring.map(feet), r), 0),
      ),
    0,
  );
  return total < 1e-6 ? 0 : total;
}
export const nf = (n: number) => Math.round(n).toLocaleString("en-US");
export const areas = new Map([
  ["bluegrass_area", "Lawn"],
  ["native_area", "Native grass"],
  ["landscape_bed", "Beds"],
  ["plow", "Plow"],
  ["hand_shovel", "Hand shovel"],
]);
export function contents(data: Data, scene: Scene, work: Work[], center: XY, r: number) {
  const totals = new Map<string, number>(),
    ids = new Set<string>();
  for (const f of scene.collections.areas) {
    const p = f.properties!;
    if (!areas.has(p.t)) continue;
    const n = clipped(f.geometry, center, r);
    if (n > 1e-6) {
      totals.set(p.t, (totals.get(p.t) || 0) + n);
      if (p.id) ids.add(p.id);
    }
  }
  const within = (p?: XY) => p && distance(center, p) <= r;
  const items = data.items.filter((i) => {
    if (ids.has(i.id)) return true;
    const g = scene.geometry.get(i.id);
    return (
      (i.subLayerKey === "tree" || i.layerKey === "irrigation") && within(spot(i) || (g && coords(g)[0]))
    );
  });
  const orders = work.filter((w) => within(spot(w)));
  const lines = Array.from(areas).flatMap(([k, label]) => {
    const a = totals.get(k);
    return a ? [`${label}: ${Math.round(a) ? nf(a) : "Under 1"} sq ft`] : [];
  });
  const counts = [
    items.filter((i) => i.subLayerKey === "tree").length,
    items.filter((i) => i.layerKey === "irrigation").length,
    orders.length,
  ];
  counts.forEach((n, i) => {
    if (n) lines.push(["Trees", "Irrigation items", "Open work orders"][i] + ": " + nf(n));
  });
  return { lines, entries: [...items, ...orders], totals };
}
