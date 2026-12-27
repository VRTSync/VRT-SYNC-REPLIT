import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "tsx/esm/api";
register();
const { local, clipped, squareFeet, lengthFt, contents } = await import("../app/src/map/geometry.ts");
const { slides } = await import("../app/src/map/tour.ts");
const { join, inventory } = await import("../app/src/map/data.ts");
const center = [-104.99, 39.74],
  { world } = local(center);
const ring = (a, b, c, d) =>
  [
    [a, b],
    [c, b],
    [c, d],
    [a, d],
    [a, b],
  ].map(world);
const outer = ring(-120, -120, 120, 120),
  hole = ring(-10, -10, 10, 10);
const poly = (...coordinates) => ({ type: "Polygon", coordinates });
function near(a, b) {
  assert.ok(Math.abs(a / b - 1) < 0.01, `${a} vs ${b}`);
}
const full = Math.PI * 100 ** 2;
test("circle inside a square", () => near(clipped(poly(outer), center, 100), full));
test("half over an edge", () => near(clipped(poly(ring(-120, 0, 120, 120)), center, 100), full / 2));
test("holes subtract regardless of winding", () => {
  near(clipped(poly(outer, hole), center, 100), full - 400);
  assert.equal(clipped(poly(outer, hole), center, 5), 0);
});
test("two overlapping polygons count independently", () =>
  near(clipped({ type: "MultiPolygon", coordinates: [[outer], [outer]] }, center, 100), full * 2));
test("Denver lengths and closed area", () => {
  near(lengthFt([center, [-104.989, 39.74]]), 281.24);
  near(lengthFt([center, [-104.99, 39.741]]), 364.28);
  near(squareFeet(hole), 400);
});
const layer = { id: "water", layerKey: "irrigation", subLayerKey: "zone", isEnabled: true };
const item = { ...layer, id: "z", lng: center[0], lat: center[1], name: "Zone", props: {} };
const data = inventory({ can: { present: true }, layers: [layer], items: [item] });
const scene = join(data, new Map());
test("water alone has two slides, empty and crew none", () => {
  assert.equal(slides(data, scene).length, 2);
  assert.equal(slides({ ...data, can: { present: false } }, scene).length, 0);
  assert.equal(slides(data, { ...scene, extent: [] }).length, 0);
});
test("only safe decisions and current year, at most three decisions", () => {
  const w = {
    ...item,
    title: "Private $400",
    number: 55,
    category: "tree",
    type: "extra_work",
    status: { key: "price_sent" },
    finishedOn: new Date().toLocaleDateString("en-CA", { timeZone: "America/Denver" }),
  };
  const bad = { ...w, safety: true, number: 66 };
  const deck = slides(data, scene, {
    open: [
      bad,
      { ...w, lat: null },
      { ...w, type: "service_request" },
      { ...w, status: { key: "approved" } },
      w,
      w,
      w,
      w,
    ],
    done: [w, w, bad],
  });
  assert.equal(deck.length, 5);
  assert.equal(deck[2].text, "Trees #55");
  assert.doesNotMatch(JSON.stringify(deck), /Private|400|#66/);
  assert.equal(slides(data, scene, { open: [], done: [w, w, w, bad] })[2].records.length, 3);
  assert.equal(contents(data, scene, [w], center, 10).entries.length, 2);
});
