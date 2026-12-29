import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const bundle = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
export * from './app/src/map/print/layout';
export * from './app/src/map/print/content';
export * from './app/src/map/print/page';
export {pdf} from './app/src/map/print/pdf';
export {inventory, join} from './app/src/map/data';`,
  },
  write: false,
  platform: "node",
  format: "cjs",
  packages: "external",
  jsx: "automatic",
  bundle: true,
});
const mod = { exports: {} };
new Function("module", "exports", "require", bundle.outputFiles[0].text)(mod, mod.exports, require);
const { pages, content, inventory, join, pdf, wrap, wide, clean, short, clockLetters, project, unproject, inside } = mod.exports;

const box = (x, y, r) => ({ type: "Polygon", coordinates: [[[x - r, y - r], [x + r, y - r], [x + r, y + r], [x - r, y + r], [x - r, y - r]]] });
const kinds = { outline: "outline", bluegrass_area: "community", tree: "trees", controller: "irrigation", zone: "irrigation", plow: "snow", hand_shovel: "snow" };
function property({ zones = 30, order = false } = {}) {
  const layers = Object.entries(kinds).map(([subLayerKey, layerKey]) => ({ id: subLayerKey, layerKey, subLayerKey, displayName: subLayerKey, isEnabled: true, color: null }));
  const shapes = new Map(layers.map((l) => [l.id, []])),
    items = [];
  const add = (type, geometry, more = {}) => {
    const list = shapes.get(type);
    list.push({ type: "Feature", id: type + list.length, geometry, properties: {} });
    items.push({ id: type + list.length, name: `${type} ${list.length}`, type, layerKey: kinds[type], subLayerKey: type, feature: { layerId: type, index: list.length - 1 }, props: {}, sqFt: null, lat: null, lng: null, ...more });
  };
  add("outline", box(-105, 40, 0.002));
  items.pop();
  add("bluegrass_area", box(-105, 40, 0.0008), { sqFt: 12345 });
  for (let i = 0; i < 40; i++) add("tree", { type: "Point", coordinates: [-105.0018 + (i % 8) * 0.0005, 39.9984 + Math.floor(i / 8) * 0.0008] }, { name: i % 2 ? "Blue spruce" : "Elm" });
  for (const c of ["A", "B"]) add("controller", { type: "Point", coordinates: [c === "A" ? -105.001 : -104.999, 40] }, { name: "Clock " + c });
  for (let i = 0; i < zones; i++)
    add("zone", { type: "Point", coordinates: [-105.0015 + i * 0.0001, 39.9985 + (i % 5) * 0.0006] }, { props: { zoneNumber: String(i + 1), zoneType: "drip", controllerFeatureRef: "controller" + (i % 2) } });
  add("plow", box(-105.001, 39.999, 0.0003), { name: "Main drive", sqFt: 5000, props: order ? { clearOrder: "1", clearWhen: "2 in or more" } : {} });
  add("hand_shovel", box(-104.999, 40.001, 0.0002), { name: "Untitled polygon", sqFt: 700 });
  const data = inventory({ community: { id: "a", name: "Test Ranch", city: "" }, can: { edit: false }, layers, items });
  return { data, scene: join(data, shapes) };
}
const setup = { paper: "letter", tall: false, background: "photo", closeups: 0, checklist: false };
const job = (key, part = {}, words = {}, made = property(), open) => ({
  property: "Test Ranch",
  content: content(key, made.data, made.scene, open),
  border: made.scene.border,
  extent: made.scene.extent,
  setup: { ...setup, ...part },
  words: { callout: "", notes: "", ...words },
  by: "Pat Manager, Westwind",
  date: "Dec 28, 2026",
});
const flat = (ops) => ops.flatMap((o) => (o.k === "clip" ? flat(o.ops) : [o]));
const words = (page) => flat(page.ops).filter((o) => o.k === "text").map((o) => o.s);
const work = (n, spot = true) =>
  Array.from({ length: n }, (_, i) => ({ id: "w" + i, title: "Job " + i, locationText: "Gate", safety: i === 2, status: { key: "submitted", label: "Submitted" }, priceCents: 987654, lat: spot ? 40 : null, lng: spot ? -105 : null }));

test("text is measured, wrapped, shortened and limited to letters the font has", () => {
  assert.ok(wide("Wide", 10, 800) > wide("Wide", 10, 400));
  for (const line of wrap("A long note about the north gate " + "x".repeat(200), 9, 400, 100)) assert.ok(wide(line, 9, 400) <= 100, line);
  assert.equal(clean("Señor “Ana” Łódź 雪 🚜"), "Señor “Ana” ?ódz ? ?");
  assert.ok(short("Fix the leaning post at the mail kiosk", 9, 700, 80).endsWith("…"));
  const [lng, lat] = unproject(project([-105.0869, 39.9312]));
  assert.ok(Math.abs(lng + 105.0869) < 1e-9 && Math.abs(lat - 39.9312) < 1e-9);
});
test("clocks are told apart by their letter, or numbered when they can't be", () => {
  const clock = (name, controllerKey) => ({ id: name, name, props: { controllerKey } });
  assert.deepEqual([...clockLetters([clock("Clock A"), clock("Clock B")]).values()], ["A", "B"]);
  assert.deepEqual([...clockLetters([clock("North", "n"), clock("South", "s")]).values()], ["N", "S"]);
  assert.deepEqual([...clockLetters([clock("Pool"), clock("Park")]).values()], ["1", "2"]);
});
test("a label lands inside a shape, not in the hole or the bend", () => {
  const ring = { type: "Polygon", coordinates: [box(-105, 40, 0.002).coordinates[0], box(-105, 40, 0.0015).coordinates[0]] };
  const [x, y] = inside(ring);
  assert.ok(Math.max(Math.abs(x + 105), Math.abs(y - 40)) > 0.0015);
});
test("every map prints on every paper with nothing past the edge", () => {
  const notes = "Every word of this note has to stay on the page. ".repeat(12).slice(0, 599);
  const made = property({ zones: 90, order: true });
  for (const key of ["property", "water", "trees", "snow", "work"])
    for (const paper of ["letter", "big"])
      for (const tall of [false, true])
        for (const closeups of [0, 4])
          for (const text of ["", notes]) {
            const name = [key, paper, tall, closeups, text.length].join();
            const out = pages(job(key, { paper, tall, closeups, checklist: true }, { notes: text, callout: text.slice(0, 120) }, made, work(30)));
            assert.ok(out.pages.length >= 1, name);
            out.pages.forEach((p, n) => {
              const [w, h] = tall ? [p.w, p.h] : [p.h, p.w];
              assert.ok(w < h, name);
              assert.ok(words(p).includes(`Page ${n + 1} of ${out.pages.length}`), name);
              for (const o of p.ops) {
                if (o.k !== "text") continue;
                assert.ok(o.x >= 0 && o.x + wide(o.s, o.size, o.w) <= p.w - 20 && o.y <= p.h - 20, `${name} page ${n + 1}: ${o.s}`);
              }
              const lines = p.ops.filter((o) => o.k === "text" && o.s);
              for (const [i, a] of lines.entries())
                for (const b of lines.slice(i + 1)) {
                  const across = Math.min(a.x + wide(a.s, a.size, a.w), b.x + wide(b.s, b.size, b.w)) - Math.max(a.x, b.x);
                  const down = Math.min(a.y, b.y) - Math.max(a.y - a.size * 0.72, b.y - b.size * 0.72);
                  assert.ok(across < 0.5 || down < 0.5, `${name} page ${n + 1}: "${a.s}" over "${b.s}"`);
                }
            });
          }
});
test("the picture is as wide as its view, so the scale bar is right", () => {
  const out = pages(job("trees"));
  const { view, w, h } = out.pictures[0];
  assert.ok(Math.abs((view[2] - view[0]) / (view[3] - view[1]) - w / h) < 1e-6);
  const p = out.pages[0],
    bar = p.ops.findIndex((o) => o.k === "text" && / ft$/.test(o.s)),
    [a, b] = p.ops.slice(bar + 1, bar + 3);
  const feet = Number(p.ops[bar].s.replace(/\D/g, ""));
  const across = ((view[2] - view[0]) * 131479725 * Math.cos((40 * Math.PI) / 180) * (a.w + b.w)) / w;
  assert.ok(Math.abs(across - feet) < feet * 0.01, `${feet} ft drawn as ${across}`);
});
test("close-ups count only what is on the page; the whole map counts everything", () => {
  const out = pages(job("trees", { closeups: 4 }));
  assert.equal(out.pages.length, 5);
  assert.equal(out.pictures.length, 5);
  assert.ok(words(out.pages[0]).includes("20"));
  assert.ok(words(out.pages[1]).includes("On this page") && !words(out.pages[1]).includes("20"));
  assert.match(out.pages[1].title, /close-up A/);
});
test("irrigation: every zone is on the checklist, numbers show on close-ups, pipes are never drawn", () => {
  const out = pages(job("water", { closeups: 2, checklist: true }));
  const list = words(out.pages.at(-1));
  for (let i = 1; i <= 30; i++) assert.ok(list.includes("Zone " + i), "zone " + i);
  assert.ok(list.includes("Drip"));
  assert.ok(!words(out.pages[0]).includes("17") && out.pages.slice(1, 3).some((p) => words(p).includes("17")));
  assert.equal(content("water", ...Object.values(property())).lines.length, 0);
});
test("snow: a clearing order prints its numbers and when, and unnamed walks get a name", () => {
  const [page, list] = pages(job("snow", { checklist: true }, {}, property({ order: true }))).pages.map(words);
  assert.ok(page.includes("Clear in this order") && page.includes("Main drive") && page.includes("2 in or more"));
  assert.ok(page.includes("5,000 sq ft") && list.includes("Walk 1"));
  assert.ok(!list.join().includes("Untitled"));
});
test("work orders: safety first, no prices, and a long list moves to the checklist on its own", () => {
  const few = pages(job("work", {}, {}, property(), work(4))).pages;
  assert.equal(few.length, 1);
  const s = words(few[0]);
  assert.ok(s.indexOf("Job 2") < s.indexOf("Job 0"));
  assert.ok(!s.join().match(/9,?876|\$/));
  const many = pages(job("work", {}, {}, property(), work(80))).pages;
  assert.ok(many.length > 1 && words(many[0]).some((t) => /^And \d+ more, on the checklist/.test(t)));
  const listed = many.slice(1).flatMap(words);
  for (let i = 0; i < 80; i++) assert.ok(listed.includes("Job " + i));
  const lost = words(pages(job("work", {}, {}, property(), work(2, false))).pages[0]);
  assert.ok(lost.some((t) => t.includes("Not on the map")));
});
test("no photo: no picture is asked for and no picture credit is printed", () => {
  const out = pages(job("property", { background: "none" }));
  assert.equal(out.pictures.length, 0);
  assert.ok(!words(out.pages[0]).join().includes("Mapbox"));
  assert.ok(words(pages(job("property")).pages[0]).join().includes("© Mapbox, © OpenStreetMap"));
});
test("the PDF has the right pages, embedded fonts and an index that points at every object", async () => {
  const out = pages(job("snow", { closeups: 2, paper: "big" }));
  const font = (w) => new Uint8Array(readFileSync(`app/src/map/print/inter-${w}.ttf`));
  const jpeg = { kind: "jpeg", width: 1, height: 1, bytes: new Uint8Array([255, 216, 255, 217]) };
  const file = Buffer.from(
    await pdf(
      out.pages,
      new Map([...out.pictures.map((p) => [p.key, jpeg]), ["vrtsync", { kind: "rgba", width: 1, height: 1, bytes: new Uint8Array([1, 2, 3, 4]) }]]),
      { 400: font(400), 700: font(700), 800: font(800) },
      "Test Ranch (Snow)",
    ),
  ).toString("latin1");
  assert.match(file, /^%PDF-1\.5/);
  assert.equal(file.match(/\/Type\/Page\//g).length, out.pages.length);
  assert.equal(file.match(/\/MediaBox\[0 0 1224 792\]/g).length, out.pages.length);
  assert.equal(file.match(/\/FontFile2/g).length, 3);
  assert.match(file, /\/PrintScaling\/None/);
  const index = Number(/startxref\n(\d+)/.exec(file)[1]);
  const rows = file.slice(index).match(/\d{10} 00000 n /g);
  rows.forEach((r, i) => assert.ok(file.startsWith(`${i + 1} 0 obj`, Number(r.slice(0, 10))), "object " + (i + 1)));
});
