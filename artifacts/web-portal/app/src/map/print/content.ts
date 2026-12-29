import type { Geometry, Position } from "geojson";
import { ordered } from "../views/Snow";
import { snowTotals, rank, spot, coords, type Data, type Item, type Scene, type Work, type XY } from "../data";
import { color, group, label, layerName } from "../kinds";
import { treeGroups } from "../trees";
import type { views } from "./maps";
/** What one kind of map shows, taken from the same data as the map on screen. Spots are longitude and latitude. */
export type Area = { rings: XY[][]; fill: string; op: number; edge: string };
export type Mark = {
  p: XY;
  color: string;
  /** dot: small and plain until a close-up. badge: always has its letters. pin: a numbered work order. */
  as: "dot" | "tree" | "badge" | "clock" | "pin";
  text?: string;
};
export type Row = {
  name: string;
  value?: string;
  color: string;
  as: "area" | "line" | Mark["as"];
  text?: string;
  /** Spots behind the count, so a close-up counts only its own. */
  spots?: XY[];
  unit?: string;
};
export type Job = { title: string; sub: string; color: string };
export type Block = { name: string; text?: string; color?: string; note?: string; rows: { name: string; detail: string }[] };
export type Content = {
  key: views;
  areas: Area[];
  lines: { path: XY[]; color: string }[];
  marks: Mark[];
  legend: Row[];
  jobs: Job[];
  checklist: Block[];
  empty: boolean;
};
const num = (n: number) => Math.round(n).toLocaleString("en-US");
const sqFt = (n: number) => num(n) + " sq ft";
export const many = (n: number, one: string, more = one + "s") => `${num(n)} ${n === 1 ? one : more}`;
const polygons = (g: Geometry): Position[][][] =>
  g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
const paths = (g: Geometry): Position[][] =>
  g.type === "LineString" ? [g.coordinates] : g.type === "MultiLineString" ? g.coordinates : [];
export const PLOW = "#2563eb",
  SHOVEL = "#db2777",
  SAFETY = "#b91c1c",
  PIN = "#0c1d31";

/** The spot in a shape furthest from its edges, where a label is easiest to read. */
export function inside(g: Geometry): XY | undefined {
  let best: XY | undefined,
    room = -1;
  for (const rings of polygons(g)) {
    const xs = rings[0].map((p) => p[0]),
      ys = rings[0].map((p) => p[1]);
    const [w, s, e, n] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const k = Math.cos((s * Math.PI) / 180);
    for (let i = 1; i < 40; i++)
      for (let j = 1; j < 40; j++) {
        const x = w + ((e - w) * i) / 40,
          y = s + ((n - s) * j) / 40;
        let within = false,
          near = Infinity;
        for (const r of rings)
          for (let a = 0, b = r.length - 1; a < r.length; b = a++) {
            const [ax, ay] = r[a],
              [bx, by] = r[b];
            if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) within = !within;
            const dx = (bx - ax) * k,
              dy = by - ay,
              px = (x - ax) * k,
              py = y - ay;
            const t = Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy || 1)));
            near = Math.min(near, Math.hypot(px - t * dx, py - t * dy));
          }
        if (within && near > room) {
          room = near;
          best = [x, y];
        }
      }
  }
  return best;
}
const middle = (g: Geometry) => (g.type === "Point" ? (g.coordinates as XY) : (inside(g) ?? coords(g)[0]));

/** Clocks are often all named "Clock A", "Clock B": use the part that tells them apart. */
export function clockLetters(clocks: Item[]) {
  const wanted = clocks.map((i) => {
    const key = i.props.controllerKey?.trim() || /(?:clock|controller|timer)\s*#?\s*([a-z0-9]{1,3})\b/i.exec(i.name)?.[1];
    return (key || "").slice(0, 3).toUpperCase();
  });
  const good = wanted.every((k, n) => k && wanted.indexOf(k) === n);
  return new Map(clocks.map((i, n) => [i.id, good ? wanted[n] : String(n + 1)]));
}
const start = (key: views): Content => ({
  key,
  areas: [],
  lines: [],
  marks: [],
  legend: [],
  jobs: [],
  checklist: [],
  empty: true,
});
/** Everything mapped except irrigation and snow, which have maps of their own. */
function property(data: Data, scene: Scene) {
  const out = start("property");
  const layers = data.layers
    .filter((l) => !["irrigation", "snow"].includes(group(l).key) && l.layerKey !== "outline")
    .sort((a, b) => rank(a.subLayerKey) - rank(b.subLayerKey));
  const rows = new Map<string, Row & { area: number; count: number }>();
  for (const l of layers) {
    const t = l.subLayerKey,
      c = color(t, l.color);
    for (const source of ["areas", "lines", "trees", "points"] as const)
      for (const f of scene.collections[source]) {
        if (f.properties!.layer !== l.id) continue;
        const as = t === "tree" ? "tree" : source === "areas" ? "area" : source === "lines" ? "line" : "badge";
        const paint = t === "tree" ? "#2f6b2a" : c,
          letter = label(t)[0].toUpperCase();
        const key = t + ":" + as + ":" + paint;
        const row = rows.get(key) ?? { name: layerName(t), color: paint, as, text: letter, spots: [], area: 0, count: 0 };
        rows.set(key, row);
        row.count++;
        if (as === "area") {
          row.area += Number(data.items.find((i) => i.id === f.properties!.id)?.sqFt) || 0;
          const solid = ["buildings", "amenities", "site"].includes(l.layerKey);
          for (const rings of polygons(f.geometry))
            out.areas.push({ rings: rings as XY[][], fill: c, op: solid ? 0.6 : 0.5, edge: c });
        } else if (as === "line") for (const path of paths(f.geometry)) out.lines.push({ path: path as XY[], color: c });
        else
          for (const p of coords(f.geometry)) {
            out.marks.push({ p, color: paint, as: as as Mark["as"], text: letter });
            row.spots!.push(p);
          }
      }
  }
  out.legend = [...rows.values()].map(({ area, count, ...r }) => ({
    ...r,
    value: area ? sqFt(area) : num(count),
    spots: r.spots!.length ? r.spots : undefined,
  }));
  out.marks.sort((a, b) => Number(a.as !== "tree") - Number(b.as !== "tree"));
  return out;
}
function water(data: Data, scene: Scene) {
  const out = start("water"),
    model = scene.irrigation,
    letters = clockLetters(model.controllers);
  const at = (i: Item) => {
    const g = scene.geometry.get(i.id);
    return g ? middle(g) : spot(i);
  };
  const seen = new Set<Item[]>();
  const groups: (Item | undefined)[] = [...model.controllers, undefined];
  for (const clock of groups) {
    const zones = data.items.filter(
      (i) => i.subLayerKey === "zone" && (clock ? model.clocks.get(i.id) === clock.id : !model.clocks.get(i.id)),
    );
    if (!clock && !zones.length) continue;
    zones.sort((a, b) =>
      (a.props.zoneNumber || "~").localeCompare(b.props.zoneNumber || "~", "en", { numeric: true }),
    );
    const c = (clock && model.colors.get(clock.id)) || "#64748b";
    const spots: XY[] = [];
    for (const z of zones) {
      const g = scene.geometry.get(z.id),
        p = at(z);
      if (g) for (const rings of polygons(g)) out.areas.push({ rings: rings as XY[][], fill: c, op: 0.35, edge: c });
      if (!p) continue;
      spots.push(p);
      // Zones in one valve box share a spot, so they share a label.
      const box = model.boxByZone.get(z.id);
      if (box && seen.has(box)) continue;
      if (box) seen.add(box);
      const names = (box ?? [z]).map((i) => i.props.zoneNumber || "?");
      out.marks.push({ p, color: c, as: "dot", text: names.length > 3 ? `${names[0]} +${names.length - 1}` : names.join(", ") });
    }
    const text = clock ? letters.get(clock.id)! : "?";
    out.legend.push({
      name: clock ? clock.name : "No clock recorded",
      color: c,
      as: "clock",
      text,
      value: many(zones.length, "zone"),
      spots,
      unit: "zone",
    });
    if (zones.length)
      out.checklist.push({
        name: clock ? clock.name : "No clock recorded",
        text,
        color: c,
        note: many(zones.length, "zone"),
        rows: zones.map((z) => ({ name: "Zone " + (z.props.zoneNumber || "?"), detail: (z.props.zoneType || "").trim().replace(/^./, (c) => c.toUpperCase()) })),
      });
  }
  // Backflows, valves and the rest.
  const others = new Map<string, Row>();
  for (const i of data.items) {
    if (i.layerKey !== "irrigation" || ["zone", "controller"].includes(i.subLayerKey)) continue;
    const p = at(i);
    if (!p) continue;
    const t = i.subLayerKey,
      c = color(t, data.layers.find((l) => l.id === data.ids.get(i.id))?.color ?? null),
      text = label(t)[0].toUpperCase();
    out.marks.push({ p, color: c, as: "badge", text });
    const row = others.get(t) ?? { name: layerName(t), color: c, as: "badge" as const, text, spots: [] };
    row.spots!.push(p);
    row.value = num(row.spots!.length);
    others.set(t, row);
  }
  out.legend.push(...others.values());
  for (const clock of model.controllers) {
    const p = at(clock);
    if (p) out.marks.push({ p, color: model.colors.get(clock.id) || "#64748b", as: "clock", text: letters.get(clock.id) });
  }
  return out;
}
function trees(data: Data, scene: Scene) {
  const out = start("trees");
  const { rows } = treeGroups(data.items, "Kind");
  const other: Row = { name: "Other kinds", color: rows[10]?.color ?? "#cbd5e1", as: "tree", spots: [] };
  rows.forEach(({ key, list, color }, n) => {
    const spots = list.flatMap((i) => {
      const g = scene.geometry.get(i.id),
        p = g ? middle(g) : spot(i);
      return p ? [p] : [];
    });
    out.marks.push(...spots.map((p) => ({ p, color, as: "tree" as const })));
    if (n < 10) out.legend.push({ name: key, color, as: "tree", value: num(spots.length), spots });
    else other.spots!.push(...spots);
  });
  if (other.spots!.length) out.legend.push({ ...other, value: num(other.spots!.length) });
  return out;
}
function snow(data: Data, scene: Scene) {
  const out = start("snow");
  const items = data.items.filter((i) => i.layerKey === "snow");
  const steps = ordered(items);
  const paint = (t: string, c: string | null) => (t === "plow" ? PLOW : t === "hand_shovel" ? SHOVEL : color(t, c));
  const names = new Map<string, string>(),
    seen = new Map<string, number>();
  const layers = data.layers.filter((l) => l.layerKey === "snow").sort((a, b) => rank(a.subLayerKey) - rank(b.subLayerKey));
  for (const l of layers) {
    const t = l.subLayerKey,
      c = paint(t, l.color);
    for (const source of ["areas", "lines", "points"] as const)
      for (const f of scene.collections[source]) {
        if (f.properties!.layer !== l.id) continue;
        const id = String(f.properties!.id),
          n = (seen.get(t) ?? 0) + 1,
          at = steps.findIndex((s) => s.id === id);
        seen.set(t, n);
        for (const rings of polygons(f.geometry))
          out.areas.push({ rings: rings as XY[][], fill: c, op: t === "hand_shovel" ? 0.72 : 0.45, edge: c });
        for (const path of paths(f.geometry)) out.lines.push({ path: path as XY[], color: c });
        const short = at >= 0 ? String(at + 1) : t === "plow" ? "P" + n : t === "atv" ? "A" + n : "";
        if (id) names.set(id, short);
        const p = middle(f.geometry);
        if (p && (short || source === "points"))
          out.marks.push({ p, color: at >= 0 ? PIN : t === "plow" ? "#1e3a8a" : c, as: "badge", text: short || label(t)[0].toUpperCase() });
      }
  }
  const totals = snowTotals(data, scene);
  const verb: Record<string, string> = { plow: "Plow", hand_shovel: "Shovel by hand", atv: "ATV plow" };
  for (const t of [...new Set([...layers.map((l) => l.subLayerKey), ...totals.keys()])]) {
    const sum = totals.get(t),
      count = sum?.count ?? items.filter((i) => i.subLayerKey === t).length;
    if (!count) continue;
    const c = paint(t, layers.find((l) => l.subLayerKey === t)?.color ?? null);
    const line = out.lines.some((l) => l.color === c) && !out.areas.some((a) => a.fill === c);
    out.legend.push({
      name: verb[t] ?? layerName(t),
      color: c,
      as: line ? "line" : "area",
      value: sum?.area ? sqFt(sum.area) : num(count),
    });
    const rows = items
      .filter((i) => i.subLayerKey === t && !steps.includes(i))
      .map((i, n) => ({
        name: names.get(i.id) || (i.named === false || /^untitled/i.test(i.name) ? `${t === "hand_shovel" ? "Walk" : "Area"} ${n + 1}` : i.name),
        detail: i.sqFt ? sqFt(i.sqFt) : "",
      }));
    if (rows.length)
      out.checklist.push({ name: verb[t] ?? layerName(t), color: c, note: sum?.area ? sqFt(sum.area) : undefined, rows });
  }
  out.legend.reverse();
  out.legend.sort((a, b) => Number(b.name === "Plow") - Number(a.name === "Plow"));
  if (steps.length) {
    out.checklist.unshift({
      name: "Clear in this order",
      rows: steps.map((i, n) => ({ name: `${n + 1}. ${i.name}`, detail: i.props.clearWhen || "" })),
    });
    out.jobs = steps.map((i) => ({ title: i.name, sub: i.props.clearWhen || "", color: PIN }));
  }
  return out;
}
/**
 * Open work orders with the same numbers on the map and in the list: the ones with a spot first, safety before the rest.
 * The list already holds only what this person may see, and carries no prices.
 */
function work(open: Work[]) {
  const out = start("work");
  const jobs = [...open].sort((a, b) => Number(!!spot(b)) - Number(!!spot(a)) || Number(b.safety) - Number(a.safety));
  jobs.forEach((w, n) => {
    const p = spot(w),
      c = w.safety ? SAFETY : p ? PIN : "#64748b";
    const sub = [w.safety && "Safety", w.status.label, w.locationText, !p && "Not on the map"].filter(Boolean).join(". ");
    if (p) out.marks.unshift({ p, color: c, as: "pin", text: String(n + 1) });
    out.jobs.push({ title: w.title, sub, color: c });
    out.checklist.push({ name: w.title, text: String(n + 1), color: c, rows: [{ name: "", detail: sub }] });
  });
  return out;
}
export function content(key: views, data: Data, scene: Scene, open?: Work[]): Content {
  const out =
    key === "property"
      ? property(data, scene)
      : key === "water"
        ? water(data, scene)
        : key === "trees"
          ? trees(data, scene)
          : key === "snow"
            ? snow(data, scene)
            : work(open ?? []);
  return { ...out, empty: !out.areas.length && !out.lines.length && !out.marks.length && !out.jobs.length };
}
