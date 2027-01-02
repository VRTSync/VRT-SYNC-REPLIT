import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const load = async (file) => {
  const { outputFiles } = await build({ entryPoints: [path.join(root, "app/src/reports", file)], bundle: true, write: false, format: "esm", platform: "node", jsx: "automatic", packages: "bundle", define: { "import.meta.env": "{}" }, loader: { ".ttf": "dataurl" } });
  return import("data:text/javascript;base64," + Buffer.from(outputFiles[0].text).toString("base64"));
};
const { periods, span, PARTS } = await load("model.ts");
const { reportPages } = await load("paper.ts");
const { recent, together } = await load("water.ts");
const texts = (pages) => pages.map((p) => p.ops.filter((o) => o.k === "text").map((o) => o.s));
const about = { property: "Fox Hollow", title: "Board packet", sub: "Dec 2026", by: "Pat", date: "Dec 31, 2026" };
const work = (n, o = {}) => ({ id: "w" + n, number: n, title: "Job " + n, category: "tree", type: "extra_work", contractor: "Green Co", place: null, priceCents: 42000, finishedOn: "2026-12-10", waiting: null, status: "Completed", decision: false, safety: false, outside: null, ...o });
const report = (o = {}) => ({ today: "2026-12-31", community: "Fox Hollow", finished: [], services: [], open: [], invoices: [], ...o });
const all = new Set(PARTS.map((p) => p.key));

test("dates never run past today or outside their month", () => {
  const p = periods("2026-03-31");
  assert.deepEqual(p.recent.map((x) => [x.key, x.from, x.to]), [["30", "2026-03-02", "2026-03-31"], ["90", "2026-01-01", "2026-03-31"], ["year", "2026-01-01", "2026-03-31"]]);
  assert.equal(periods("2026-12-31").recent[1].from, "2026-10-01");
  assert.equal(p.months.length, 12);
  assert.deepEqual([p.months[0].to, p.months[1].from, p.months[1].to, p.months[11].from], ["2026-03-31", "2026-02-01", "2026-02-28", "2025-04-01"]);
  assert.equal(span("2025-12-20", "2026-01-05"), "Dec 20, 2025 to Jan 5, 2026");
});
test("a long packet runs on to more pages and drops nothing", () => {
  const finished = Array.from({ length: 60 }, (_, i) => work(i + 1));
  const pages = reportPages(report({ finished }), all, about);
  assert.ok(pages.length > 2);
  const said = texts(pages);
  for (const w of finished) assert.equal(said.flat().filter((s) => s === w.title).length, 1, w.title);
  said.forEach((s, i) => assert.ok(s.includes(`Page ${i + 1} of ${pages.length}`)));
  for (const p of pages) for (const o of p.ops) if (o.k === "text") assert.ok(o.y < p.h - 25, o.s);
});
test("only the chosen parts are printed", () => {
  const r = report({ finished: [work(1)], open: [work(2, { finishedOn: null, decision: true, title: "Price it" }), work(3, { finishedOn: null, title: "Fix it" })] });
  const some = texts(reportPages(r, new Set(["decisions"]), about)).flat();
  assert.ok(some.includes("Price it") && !some.includes("Fix it") && !some.includes("Job 1"));
  const every = texts(reportPages(r, all, about)).flat();
  assert.equal(every.filter((s) => s === "Price it").length, 1);
  assert.ok(every.includes("Fix it") && every.includes("Job 1"));
});
test("water adds every meter up, and is left out when there are no bills", () => {
  const use = (gallons) => ({ gallons, cost: null, full: true });
  const meter = (id, a, b) => ({ id, name: "Meter " + id, number: id, unit: "gal", months: { "2025-07": use(a), "2026-07": use(b) } });
  const w = { today: "2026-12-31", can: {}, meters: [meter("a", 50000, 90000), meter("b", 50000, 50000)], notes: [], bills: [] };
  const t = together(w);
  assert.deepEqual([t.year, t.total, t.c.pct, t.look.length], [2026, 140000, 40, 1]);
  assert.equal(together({ ...w, meters: [] }), undefined);
  const said = texts(reportPages(report(), all, about, w)).flat();
  assert.ok(said.some((s) => s.includes("40% more than the same months of 2025")) && said.includes("Meter a"));
  assert.ok(!texts(reportPages(report(), all, about)).flat().includes("Water"));
});

test("the Dashboard shows only recent water nobody is checking, even in January", () => {
  const use = (gallons, full = true) => ({ gallons, cost: null, full });
  const w = (notes, extra = {}) => ({ today: "2027-02-05", can: {}, notes, bills: [], meters: [
    { id: "a", name: "Pool", number: "1", unit: "gal", months: { "2025-07": use(50000), "2026-07": use(90000), "2025-11": use(50000), "2026-11": use(90000), "2025-12": use(50000), "2026-12": use(70000), "2026-01": use(50000), "2027-01": use(50000), ...extra } },
  ] });
  assert.deepEqual(recent(w([])).map((f) => f.month), ["2026-12", "2026-11"]);
  assert.deepEqual(recent(w([{ meterId: "a", month: "2026-12", text: null, work: { id: "x", number: 1, open: true } }])).map((f) => f.month), ["2026-11"]);
  assert.deepEqual(recent(w([{ meterId: "a", month: "2026-11", text: "New sod", work: null }])).map((f) => f.month), ["2026-12"]);
  // A month that is only partly billed does not push an older one off.
  assert.equal(recent(w([], { "2027-02": use(10, false) })).length, 2);
  assert.deepEqual(recent({ ...w([]), meters: [] }), []);
});
