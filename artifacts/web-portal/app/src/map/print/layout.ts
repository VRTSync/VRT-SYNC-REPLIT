import type { Scene, XY } from "../data";
import type { Block, Content, Mark, Row } from "./content";
import { many } from "./content";
import { MAPS, type Words } from "./maps";
import { INK, LINE, SOFT, mid, on, short, text, wide, wrap, type Op, type P, type Page } from "./page";
/** Turns one map into printed pages. No browser needed, so the same input always gives the same pages. */
export type Setup = {
  paper: "letter" | "big";
  tall: boolean;
  background: "photo" | "light" | "none";
  closeups: 0 | 2 | 4 | 6;
  checklist: boolean;
};
export type Job = {
  property: string;
  content: Content;
  border: Scene["border"];
  extent: XY[];
  setup: Setup;
  words: Words;
  /** "Pat Manager, Westwind Management" */
  by: string;
  /** "Dec 28, 2026" */
  date: string;
};
/** A box in Web Mercator, from 0 to 1 across the world, y down. */
export type View = [number, number, number, number];
export type Picture = { key: string; view: View; w: number; h: number };
const IN = 72;
export const project = ([lng, lat]: XY): P => [
  (lng + 180) / 360,
  (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2,
];
export const unproject = ([x, y]: P): XY => [
  x * 360 - 180,
  (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI,
];
/** Feet across one unit of Mercator at this height on the map. */
const feet = (y: number) => 131479725 * Math.cos((unproject([0, y])[1] * Math.PI) / 180);
export const paper = (s: Pick<Setup, "paper" | "tall">): P => {
  const [a, b] = s.paper === "big" ? [17, 11] : [11, 8.5];
  return s.tall ? [b * IN, a * IN] : [a * IN, b * IN];
};
const box = (ps: P[]): View => {
  let [a, b, c, d] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of ps) {
    a = Math.min(a, x);
    b = Math.min(b, y);
    c = Math.max(c, x);
    d = Math.max(d, y);
  }
  return [a, b, c, d];
};
const holds = (v: View, [x, y]: P) => x >= v[0] && x <= v[2] && y >= v[1] && y <= v[3];
/** The box, widened to the shape of the picture, with room around it. */
function frame(b: View, w: number, h: number, pad = 0.03): View {
  const least = 120 / feet((b[1] + b[3]) / 2);
  let x = Math.max(b[2] - b[0], least) * (1 + pad * 2),
    y = Math.max(b[3] - b[1], least) * (1 + pad * 2);
  if (x / y < w / h) x = (y * w) / h;
  else y = (x * h) / w;
  const [cx, cy] = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
  return [cx - x / 2, cy - y / 2, cx + x / 2, cy + y / 2];
}
export type Tile = { box: View; name: string };
/** Splits the property into parts that each fill the page as well as they can. Parts with nothing in them are left out. */
export function split(b: View, parts: number, w: number, h: number, spots: P[]): Tile[] {
  if (!parts) return [];
  let best = { size: Infinity, cols: 1, rows: 1 };
  const [bw, bh] = [b[2] - b[0], b[3] - b[1]];
  for (let cols = 1; cols <= parts; cols++) {
    if (parts % cols) continue;
    const rows = parts / cols,
      size = Math.max(bw / cols / w, bh / rows / h);
    if (size < best.size * 0.999) best = { size, cols, rows };
  }
  const tiles: View[] = [];
  for (let r = 0; r < best.rows; r++)
    for (let c = 0; c < best.cols; c++) {
      const t: View = [
        b[0] + (bw * c) / best.cols,
        b[1] + (bh * r) / best.rows,
        b[0] + (bw * (c + 1)) / best.cols,
        b[1] + (bh * (r + 1)) / best.rows,
      ];
      if (spots.some((p) => holds(t, p))) tiles.push(t);
    }
  return tiles.length < 2 ? [] : tiles.map((box, i) => ({ box, name: "ABCDEF"[i] }));
}
/** Shapes drawn from the top of a column down, and how tall they came out. */
type Drawn = { ops: Op[]; h: number };
const shift = (ops: Op[], x: number, y: number): Op[] =>
  ops.map((o) =>
    o.k === "path"
      ? { ...o, d: o.d.map((r) => r.map(([a, b]): P => [a + x, b + y])) }
      : o.k === "clip"
        ? { ...o, x: o.x + x, y: o.y + y, ops: shift(o.ops, x, y) }
        : { ...o, x: o.x + x, y: o.y + y },
  );
function stack(parts: (Drawn | undefined)[], gap: number): Drawn {
  let h = 0;
  const ops: Op[] = [];
  for (const p of parts) {
    if (!p?.h) continue;
    if (h) h += gap;
    ops.push(...shift(p.ops, 0, h));
    h += p.h;
  }
  return { ops, h };
}
const roundRect = (x: number, y: number, w: number, h: number, r: number, fill: string, stroke?: string, sw?: number): Op => ({
  k: "rect", x, y, w, h, r, fill, stroke, sw,
});
/** The small picture in front of a line in the legend, centered on x and y. */
function sample(r: Pick<Row, "as" | "color" | "text">, x: number, y: number, k: number): Op[] {
  if (r.as === "area") return [{ k: "rect", x: x - 6 * k, y: y - 4 * k, w: 12 * k, h: 8 * k, r: 1.5 * k, fill: r.color, op: 0.75, stroke: r.color, sw: 0.7 }];
  if (r.as === "line") return [{ k: "path", open: true, d: [[[x - 6 * k, y], [x + 6 * k, y]]], stroke: r.color, sw: 2 * k }];
  if (r.as === "tree") return [{ k: "dot", x, y, r: 4 * k, fill: r.color, stroke: INK, sw: 0.5 }];
  if (r.as === "clock") return [roundRect(x - 6 * k, y - 6 * k, 12 * k, 12 * k, 2.5 * k, r.color), mid(x, y, r.text ?? "", (r.text?.length ?? 0) > 1 ? 5.5 * k : 7.5 * k, 800, on(r.color))];
  return [{ k: "dot", x, y, r: 5.5 * k, fill: r.color }, mid(x, y, r.text ?? "", 6.5 * k, 800, on(r.color))];
}
const heading = (s: string, k: number): Drawn => ({ ops: [text(0, 9 * k, s, 9.5 * k, 800)], h: 13 * k });
function legend(rows: Row[], k: number, w: number, cols: number, view?: View): Drawn {
  const shown = rows.flatMap((r) => {
    if (!view || !r.spots) return [r];
    const n = r.spots.filter((p) => holds(view, project(p))).length;
    return n ? [{ ...r, value: r.unit ? many(n, r.unit) : n.toLocaleString("en-US") }] : [];
  });
  const line: Row = { name: "Property line", color: INK, as: "line" };
  const all = [...shown, line],
    per = Math.ceil(all.length / cols),
    gap = 14 * k,
    cw = (w - gap * (cols - 1)) / cols,
    step = 13.5 * k;
  const ops = all.flatMap((r, i) => {
    const x = Math.floor(i / per) * (cw + gap),
      y = (i % per) * step + step / 2,
      value = r.value ?? "",
      vw = value ? wide(value, 8.5 * k, 700) + 6 * k : 0;
    return [
      ...sample(r, x + 7 * k, y, k),
      text(x + 18 * k, y + 3 * k, short(r.name, 8.5 * k, 400, cw - 18 * k - vw), 8.5 * k),
      ...(value ? [text(x + cw, y + 3 * k, value, 8.5 * k, 700, INK, "right")] : []),
    ];
  });
  return { ops, h: per * step };
}
/** Numbered lines: work orders, or the order snow is cleared in. Lines that don't fit are counted at the end. */
function numbered(c: Content, k: number, w: number, cols: number, room: number, listed: boolean): Drawn & { cut: number } {
  const step = 24 * k,
    gap = 14 * k,
    cw = (w - gap * (cols - 1)) / cols;
  const fits = Math.max(1, Math.floor(room / step)) * cols,
    count = c.jobs.length > fits ? Math.max(1, fits - cols) : c.jobs.length,
    cut = c.jobs.length - count,
    per = Math.ceil(count / cols);
  const ops = c.jobs.slice(0, count).flatMap((j, i): Op[] => {
    const x = Math.floor(i / per) * (cw + gap),
      y = (i % per) * step;
    return [
      { k: "dot", x: x + 7 * k, y: y + 8 * k, r: 7 * k, fill: j.color },
      mid(x + 7 * k, y + 8 * k, String(i + 1), 7.5 * k),
      text(x + 19 * k, y + 8 * k, short(j.title, 8.5 * k, 700, cw - 19 * k), 8.5 * k, 700),
      text(x + 19 * k, y + 18 * k, short(j.sub, 7.8 * k, 400, cw - 19 * k), 7.8 * k, 400, SOFT),
    ];
  });
  let h = per * step;
  if (cut) {
    ops.push(text(0, h + 10 * k, `And ${cut} more${listed ? ", on the checklist" : ""}.`, 8.5 * k, 700));
    h += 14 * k;
  }
  return { ops, h, cut };
}
function callout(s: string, k: number, w: number): Drawn | undefined {
  if (!s.trim()) return;
  const lines = wrap(s, 9 * k, 700, w - 18 * k),
    h = (21 + lines.length * 12) * k;
  return {
    h,
    ops: [
      roundRect(0.75, 0.75, w - 1.5, h - 1.5, 5 * k, "#fff7ed", "#ea580c", 1.5 * k),
      text(9 * k, 13 * k, "IMPORTANT", 7.5 * k, 800, "#c2410c"),
      ...lines.map((l, i) => text(9 * k, (25 + i * 12) * k, l, 9 * k, 700)),
    ],
  };
}
function notes(s: string, k: number, w: number): Drawn | undefined {
  const items = s.split("\n").filter((l) => l.trim());
  if (!items.length) return;
  const head = heading("Notes", k),
    ops = [...head.ops];
  let h = head.h;
  for (const item of items) {
    ops.push({ k: "dot", x: 3 * k, y: h + 5.4 * k, r: 1.3 * k, fill: INK });
    for (const l of wrap(item, 8.5 * k, 400, w - 11 * k)) {
      ops.push(text(11 * k, h + 8.5 * k, l, 8.5 * k));
      h += 11.4 * k;
    }
    h += 2.6 * k;
  }
  return { ops, h };
}
function north(k: number): Drawn {
  const p = (d: P[]): P[] => d.map(([x, y]) => [x * k, y * k]);
  return {
    h: 38 * k,
    ops: [
      { k: "path", d: [p([[13, 0], [22, 27], [13, 21], [4, 27]])], fill: INK },
      { k: "path", d: [p([[13, 0], [13, 21], [4, 27]])], fill: "#94a3b8" },
      text(13 * k, 37 * k, "N", 9 * k, 800, INK, "middle"),
    ],
  };
}
/** A bar of a round number of feet, right when the page is printed at 100%. */
function ruler(perPoint: number, k: number, max: number): Drawn & { w: number } {
  const sizes = [10, 20, 40, 50, 100, 150, 200, 300, 400, 500, 1000, 2000, 5000];
  const n = sizes.filter((s) => s / perPoint <= max).at(-1) ?? 10,
    w = n / perPoint;
  return {
    w,
    h: 20 * k,
    ops: [
      text(0, 8 * k, "0", 8 * k, 700),
      text(w, 8 * k, n.toLocaleString("en-US") + " ft", 8 * k, 700, INK, "right"),
      { k: "rect", x: 0, y: 12 * k, w: w / 2, h: 5 * k, fill: INK },
      { k: "rect", x: w / 2, y: 12 * k, w: w / 2, h: 5 * k, fill: "#fff", stroke: INK, sw: 0.75 },
    ],
  };
}
const M = 0.35 * IN;
/** Header and footer, and the room left between them. */
function shell(job: Job, sub: string, n: number, of: number, map: boolean) {
  const [w, h] = paper(job.setup),
    k = job.setup.paper === "big" ? 1.35 : 1,
    title = MAPS[job.content.key].title;
  const right = w - M,
    line = M + 35 * k;
  const page = `Page ${n} of ${of}`,
    room = right - M - 110 * k;
  const ops: Op[] = [
    { k: "rect", x: 0, y: 0, w, h, fill: "#ffffff" },
    text(M, M + 15 * k, short(job.property, 20 * k, 800, room), 20 * k, 800),
    text(M, M + 28 * k, title, 11 * k, 700, "#0f766e"),
    ...(sub ? [text(M + wide(title, 11 * k, 700), M + 28 * k, ", " + sub, 11 * k, 400, "#334155")] : []),
    text(right, M + 17 * k, page, 9 * k, 700, INK, "right"),
    text(right, M + 28 * k, "Printed " + job.date, 8 * k, 400, SOFT, "right"),
    { k: "rect", x: M, y: line, w: right - M, h: 2 * k, fill: INK },
  ];
  const foot = h - M - 17 * k;
  ops.push(
    { k: "img", key: "vrtsync", x: M, y: foot + 1 * k, w: 11.6 * k, h: 14 * k },
    text(M + 18 * k, foot + 7 * k, "VRTSync", 8 * k, 700),
    text(M + 18 * k, foot + 15.5 * k, short("Prepared by " + job.by, 6.8 * k, 400, (right - M) * 0.45), 6.8 * k, 400, SOFT),
  );
  if (map) {
    ops.push(text(right, foot + 6.5 * k, "Measured on the picture. Good for planning, not for a survey.", 6.8 * k, 400, SOFT, "right"));
    if (job.setup.background !== "none") ops.push(text(right, foot + 15.5 * k, "© Mapbox, © OpenStreetMap, © Maxar", 6.8 * k, 400, SOFT, "right"));
  }
  return { ops, k, w, h, top: line + 2 * k + 8 * k, bottom: foot - 7 * k, left: M, right, title: `${title}${sub ? ", " + sub : ""}` };
}
type Shell = ReturnType<typeof shell>;
function marks(list: Mark[], at: (p: XY) => P, close: boolean, k: number): Op[] {
  return list.flatMap((m): Op[] => {
    const [x, y] = at(m.p),
      s = m.text ?? "",
      long = s.length > 2;
    if (m.as === "tree") return [{ k: "dot", x, y, r: (close ? 4.2 : 2.7) * k, fill: m.color, stroke: INK, sw: 0.5 }];
    if (m.as === "dot") {
      if (!close) return [{ k: "dot", x, y, r: 3.4 * k, fill: m.color, stroke: "#fff", sw: 0.7 }];
      const w = Math.max(12.5 * k, wide(s, 7 * k, 800) + 7 * k);
      return [roundRect(x - w / 2, y - 6.25 * k, w, 12.5 * k, 6.25 * k, m.color, "#fff", 0.8), mid(x, y, s, 7 * k, 800, on(m.color))];
    }
    if (m.as === "clock") {
      const r = (close ? 8.5 : 7) * k;
      return [roundRect(x - r, y - r, r * 2, r * 2, 3 * k, m.color, "#fff", 1.4), mid(x, y, s, (close ? 11 : 9.5) * k * (long ? 0.7 : 1), 800, on(m.color))];
    }
    if (m.as === "pin") return [{ k: "dot", x, y, r: 9.5 * k, fill: m.color, stroke: "#fff", sw: 1.6 }, mid(x, y, s, (long ? 8 : 11) * k)];
    const w = Math.max(11 * k, wide(s, 7.5 * k, 800) + 6 * k);
    return [roundRect(x - w / 2, y - 5.5 * k, w, 11 * k, (s.length > 1 ? 3 : 5.5) * k, m.color, "#fff", 0.9), mid(x, y, s, 7.5 * k, 800, on(m.color))];
  });
}
/** The picture with everything on it, in a box on the page. */
function picture(job: Job, s: Shell, b: View, view: View, key: string, tiles: Tile[], close: boolean): Op[] {
  const [x, y, w, h] = b,
    { content: c, border, setup } = job,
    k = s.k;
  const f = w / (view[2] - view[0]);
  const at = (p: XY): P => {
    const [a, d] = project(p);
    return [x + (a - view[0]) * f, y + (d - view[1]) * f];
  };
  const ring = (r: XY[]) => r.map(at);
  const ops: Op[] = [];
  if (setup.background !== "none") {
    ops.push({ k: "img", key, x, y, w, h });
    if (setup.background === "light") ops.push({ k: "rect", x, y, w, h, fill: "#ffffff", op: 0.5 });
  }
  // Paper fades to white outside the property, where the screen goes dark. What's mapped out there still prints in full.
  if (border.holes.length && setup.background !== "none")
    ops.push({ k: "path", d: [[[x, y], [x + w, y], [x + w, y + h], [x, y + h]], ...border.holes.map(ring)], fill: "#ffffff", op: 0.62 });
  for (const a of c.areas) ops.push({ k: "path", d: a.rings.map(ring), fill: a.fill, op: a.op }, { k: "path", d: a.rings.map(ring), stroke: a.edge, sw: 0.5 * k });
  for (const l of c.lines) ops.push({ k: "path", open: true, d: [ring(l.path)], stroke: "#ffffff", sw: 4 * k }, { k: "path", open: true, d: [ring(l.path)], stroke: l.color, sw: 2.4 * k });
  for (const l of border.lines) ops.push({ k: "path", open: true, d: [ring(l)], stroke: "#ffffff", sw: 4 * k }, { k: "path", open: true, d: [ring(l)], stroke: INK, sw: 2 * k });
  ops.push(...marks(c.marks, at, close, k));
  for (const t of tiles) {
    const px = (v: number, o: number, start: number) => start + (v - o) * f;
    const [a, d, e, g] = [px(t.box[0], view[0], x), px(t.box[1], view[1], y), px(t.box[2], view[0], x), px(t.box[3], view[1], y)];
    ops.push(
      { k: "rect", x: a, y: d, w: e - a, h: g - d, stroke: INK, sw: 0.9 * k, dash: [4 * k, 3 * k] },
      { k: "rect", x: a, y: d, w: 17 * k, h: 16 * k, fill: INK },
      mid(a + 8.5 * k, d + 8 * k, t.name, 11 * k),
    );
  }
  const logo = 50 * k;
  if (setup.background !== "none") ops.push({ k: "img", key: "mapbox", x: x + 5 * k, y: y + h - 5 * k - (logo * 23) / 88, w: logo, h: (logo * 23) / 88 });
  return [{ k: "clip", x, y, w, h, ops }, { k: "rect", x, y, w, h, stroke: "#94a3b8", sw: 0.75 }];
}
/** Where a close-up sits in the whole property. */
function locator(job: Job, b: View, t: Tile, h: number, max: number): Drawn {
  const f = Math.min(h / (b[3] - b[1]), max / (b[2] - b[0]));
  const at = ([x, y]: P): P => [1 + (x - b[0]) * f, 1 + (y - b[1]) * f];
  const [x0, y0] = at([t.box[0], t.box[1]]),
    [x1, y1] = at([t.box[2], t.box[3]]);
  const shape = job.border.lines.map((l) => l.map((p) => at(project(p))));
  return {
    h: (b[3] - b[1]) * f + 2,
    ops: [
      ...(shape.length ? [{ k: "path", d: shape, fill: "#e2e8f0", stroke: INK, sw: 0.8 } as Op] : [{ k: "rect", x: 1, y: 1, w: (b[2] - b[0]) * f, h: (b[3] - b[1]) * f, fill: "#e2e8f0" } as Op]),
      { k: "rect", x: x0, y: y0, w: x1 - x0, h: y1 - y0, fill: "#149483", op: 0.45, stroke: "#0f766e", sw: 0.9 },
    ],
  };
}
/** Rows to tick off, in columns. They sit a little closer together when that saves a page. */
function checklists(job: Job, blocks: Block[]) {
  const roomy = ticks(job, blocks, 15.5);
  if (roomy.length < 2) return roomy;
  for (const height of [14.6, 13.8]) {
    const tight = ticks(job, blocks, height);
    if (tight.length < roomy.length) return tight;
  }
  return roomy;
}
function ticks(job: Job, blocks: Block[], height: number): ((n: number, of: number) => Page)[] {
  const s = shell(job, "", 1, 1, false),
    k = s.k,
    cols = job.content.key === "work" ? 2 : job.setup.tall ? (k > 1 ? 4 : 3) : k > 1 ? 5 : 4,
    gap = 18 * k,
    cw = (s.right - s.left - gap * (cols - 1)) / cols,
    bottom = s.bottom - 24 * k,
    row = height * k;
  const pages: Op[][] = [[]];
  let col = 0,
    y = s.top;
  const next = () => {
    y = s.top;
    if (++col === cols) {
      col = 0;
      pages.push([]);
    }
  };
  const put = (ops: Op[], h: number) => {
    pages.at(-1)!.push(...shift(ops, s.left + col * (cw + gap), y));
    y += h;
  };
  const head = (b: Block, more = false) => {
    const note = more ? "continued" : (b.note ?? ""),
      nw = note ? wide(note, 8 * k, 400) + 6 * k : 0,
      x = b.color ? (b.text ? 19 * k : 13 * k) : 0,
      lines = wrap(b.name, 9.5 * k, 800, cw - x - nw).slice(0, 3);
    const top = y > s.top ? 7 * k : 0;
    const ops: Op[] = lines.map((l, i) => text(x, top + (11 + i * 12) * k, l, 9.5 * k, 800));
    if (b.color && b.text) ops.push(roundRect(0, top, 14 * k, 14 * k, 3 * k, b.color), mid(7 * k, top + 7 * k, b.text, (b.text.length > 2 ? 6.5 : 9) * k, 800, on(b.color)));
    else if (b.color) ops.push({ k: "rect", x: 0, y: top + 3 * k, w: 9 * k, h: 9 * k, r: 2 * k, fill: b.color });
    if (note) ops.push(text(cw, top + 11 * k, note, 8 * k, 400, SOFT, "right"));
    put(ops, top + (17 + (lines.length - 1) * 12) * k);
  };
  const work = job.content.key === "work";
  for (const b of blocks) {
    if (y + (work ? 84 : 17 + 7 + 31) * k > bottom) next();
    head(b);
    for (const r of b.rows) {
      if (y + row > bottom) {
        next();
        head(b, true);
      }
      const nameW = r.name ? Math.min(wide(r.name, 8.3 * k, 700) + 6 * k, cw * 0.62) : 0;
      const blank = work ? 0 : 46 * k;
      const detail = short(r.detail, 8.3 * k, 400, cw - 13 * k - nameW - blank - 4 * k);
      const ops: Op[] = [
        { k: "rect", x: 0, y: 0, w: cw, h: 0.5, fill: LINE },
        { k: "rect", x: 0.4, y: 3.6 * k, w: 8.4 * k, h: 8.4 * k, r: 1.5, stroke: SOFT, sw: 0.8 },
        ...(r.name ? [text(13 * k, 11 * k, short(r.name, 8.3 * k, 700, nameW), 8.3 * k, 700)] : []),
        text(13 * k + nameW, 11 * k, detail, 8.3 * k, 400, "#334155"),
        ...(blank ? [{ k: "rect", x: cw - blank + 4 * k, y: 12 * k, w: blank - 4 * k, h: 0.5, fill: "#94a3b8" } as Op] : []),
      ];
      put(ops, row);
    }
    if (work) {
      const line = (at: number): Op => ({ k: "rect", x: 0, y: at * k, w: cw, h: 0.5, fill: "#94a3b8" });
      put([text(0, 11 * k, "Notes", 8.3 * k, 400, SOFT), { ...line(12), x: 28 * k, w: cw - 28 * k } as Op, line(30)], 40 * k);
    }
  }
  const sign = ["Name", "Date", "Start time", "End time"].flatMap((n, i): Op[] => {
    const w = (s.right - s.left - gap * 3) / 4,
      x = s.left + i * (w + gap);
    return [text(x, s.bottom - 5 * k, n, 8.3 * k), { k: "rect", x, y: s.bottom - 1, w, h: 0.7, fill: SOFT }];
  });
  const name = MAPS[job.content.key].checklist!.toLowerCase();
  return pages.filter((p) => p.length).map((ops) => (n, of) => {
    const page = shell(job, name, n, of, false);
    return { w: page.w, h: page.h, title: page.title, ops: [...page.ops, ...ops, ...sign] };
  });
}
/** Every page, and the satellite pictures they need. A picture's key names what it shows, so it is only fetched once. */
export function pages(job: Job): { pages: Page[]; pictures: Picture[] } {
  const { setup, content: c, words } = job,
    tall = setup.tall;
  const all = box((job.extent.length ? job.extent : c.marks.map((m) => m.p)).map(project));
  if (!all.every(Number.isFinite)) return { pages: [], pictures: [] };
  const s0 = shell(job, "", 1, 1, true),
    k = s0.k,
    gap = 12 * k,
    side = 2.15 * IN * k;
  const isWork = c.key === "work";
  const wantList = !!MAPS[c.key].checklist && c.checklist.length > 0;
  /** The words beside the map, or under it on an upright page, and the room they need. */
  function panel(perPoint: number, room: number, t?: { tile: Tile; view: View }): Drawn & { cut: number } {
    const title = isWork ? "Work orders" : t && c.legend.some((r) => r.spots) ? "On this page" : "What's shown";
    if (tall) {
      const last = 80 * k,
        width = s0.right - s0.left,
        text2 = !!(words.callout.trim() || words.notes.trim()),
        cw = text2 ? (width - last - gap * 2) / 2 : width - last - gap;
      const list = c.jobs.length ? numbered(c, k, cw, text2 ? 1 : 2, room - (isWork ? 13 : 100) * k, wantList) : undefined;
      const one = stack([heading(title, k), isWork ? list : legend(c.legend, k, cw, text2 && c.legend.length < 8 ? 1 : 2, t?.view), ...(isWork || !list ? [] : [stack([heading("Clear in this order", k), list], 0)])], 0);
      const two = stack([callout(words.callout, k, cw), notes(words.notes, k, cw)], 8 * k);
      const bar = ruler(perPoint, k, last - 8 * k),
        up = north(k),
        x = width - last;
      const where = t ? locator(job, all, t.tile, 52 * k, last) : undefined;
      const three = stack([{ ...up, ops: shift(up.ops, last / 2 - 13 * k, 0) }, { ...bar, ops: shift(bar.ops, (last - bar.w) / 2, 0) }, where && { ...where, ops: shift(where.ops, last / 2 - 18 * k, 0) }], 6 * k);
      return {
        h: Math.max(one.h, two.h, three.h),
        ops: [...one.ops, ...(text2 ? shift(two.ops, cw + gap, 0) : []), ...shift(three.ops, x, 0)],
        cut: list?.cut ?? 0,
      };
    }
    const bottom = 40 * k;
    const words2 = stack([callout(words.callout, k, side), notes(words.notes, k, side)], 9 * k);
    const where = t ? stack([heading("Where this is", k), locator(job, all, t.tile, 76 * k, side * 0.6)], 0) : undefined;
    const key = isWork ? undefined : stack([heading(title, k), legend(c.legend, k, side, 1, t?.view)], 0);
    const used = [words2, where, key].reduce((n, d) => n + (d?.h ? d.h + 9 * k : 0), bottom + 13 * k);
    const list = c.jobs.length ? numbered(c, k, side, 1, room - used, wantList) : undefined;
    const col = stack([key, list && stack([heading(isWork ? title : "Clear in this order", k), list], 0), words2, where], 9 * k);
    const up = north(k),
      bar = ruler(perPoint, k, side - 40 * k);
    return { h: col.h + bottom, ops: [...col.ops, ...shift(up.ops, 0, room - 38 * k), ...shift(bar.ops, 34 * k, room - 20 * k)], cut: list?.cut ?? 0 };
  }
  const full = s0.bottom - s0.top;
  /** Fits a part of the property on a page: how the page is shared depends on the words, and the words on the scale. */
  function fit(b: View, tile?: Tile) {
    const wide = tall ? s0.right - s0.left : s0.right - s0.left - side - gap;
    let h = full,
      view = frame(b, wide, h);
    let words = panel(1, full);
    for (let i = 0; i < 2; i++) {
      if (tall) h = Math.max(full * 0.45, full - Math.min(panelRoom, words.h) - gap);
      view = frame(b, wide, h);
      const perPoint = ((view[2] - view[0]) / wide) * feet((view[1] + view[3]) / 2);
      words = panel(perPoint, tall ? panelRoom : full, tile && { tile, view });
    }
    return { view, w: wide, h, words };
  }
  const panelRoom = full * 0.55 - gap;
  const spots = [...c.marks.map((m) => project(m.p)), ...c.areas.flatMap((a) => a.rings[0].map(project)), ...c.lines.flatMap((l) => l.path.map(project))];
  const whole = fit(all);
  const tiles = split(all, setup.closeups, whole.w, whole.h, spots);
  const lists = wantList && (setup.checklist || (isWork && whole.words.cut > 0)) ? checklists(job, c.checklist) : [];
  const of = 1 + tiles.length + lists.length;
  const pictures: Picture[] = [];
  const draw = (f: ReturnType<typeof fit>, n: number, tile?: Tile): Page => {
    const s = shell(job, tile ? "close-up " + tile.name : "", n, of, true);
    const key = "map:" + [...f.view.map((v) => v.toFixed(9)), Math.round(f.w), Math.round(f.h)].join();
    if (setup.background !== "none") pictures.push({ key, view: f.view, w: f.w, h: f.h });
    const at: P = tall ? [s.left, s.top + f.h + gap] : [s.right - side, s.top];
    return {
      w: s.w,
      h: s.h,
      title: s.title,
      ops: [...s.ops, ...picture(job, s, [s.left, s.top, f.w, f.h], f.view, key, tile ? [] : tiles, !!tile), ...shift(f.words.ops, ...at)],
    };
  };
  return {
    pages: [draw(whole, 1), ...tiles.map((t, i) => draw(fit(t.box, t), i + 2, t)), ...lists.map((l, i) => l(2 + tiles.length + i, of))],
    pictures,
  };
}
