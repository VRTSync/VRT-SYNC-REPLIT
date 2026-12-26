import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "tsx/esm/api";
import { readFileSync } from "node:fs";
register();
const { motion: m, padding, ease } = await import("../app/src/map/motion.ts");
const { features, inventory, join, outline, coords, usable } = await import("../app/src/map/data.ts");
const { daily, date, defaults } = await import("../app/src/map/state.ts");
const { basemapStyle, basemapTiles } = await import("../app/src/map/basemap.ts");
const { tiles } = await import("../app/src/map/state.ts");
const layer = { id: "a", layerKey: "irrigation", subLayerKey: "zone", isEnabled: true };
const i = {
  id: "i",
  type: "zone",
  layerKey: "irrigation",
  subLayerKey: "zone",
  feature: { layerId: "a", index: 1 },
  lat: 40,
  lng: -105,
  props: {},
};
const data = inventory({ layers: [layer], items: [i], can: { edit: false } });
const point = { type: "Point", coordinates: [1, 1] };
const ring = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 0],
];
test("guide sections 1 to 4: camera, timing, shadow and outlines", () => {
  assert.deepEqual(
    [
      m.min,
      m.max,
      m.curve,
      m.essential,
      m.bearing,
      m.pitch,
      m.whole,
      m.padX,
      m.padY,
      m.pick,
      m.point,
      m.threshold,
      m.small,
      m.large,
      m.controller,
      m.suggestion,
      m.play,
      m.fullscreen,
      m.skip,
      m.all,
    ],
    [10, 21, 1.3, true, 0, 0, 1100, 0.06, 0.04, 1300, 18.5, 9000, 18.2, 17.3, 18.4, 18.7, 900, 900, 500, 1500],
  );
  assert.deepEqual(
    [
      m.east,
      m.south,
      m.start,
      m.hold,
      m.flight,
      m.fromAll,
      m.drawAt,
      m.fromAllDrawAt,
      m.tiles,
      m.draw,
      m.fade,
      m.grow,
      m.panels,
      m.count,
      m.short,
    ],
    [0.012, 0.008, 11.6, 350, 3400, 2600, 2800, 2100, 1500, 1500, 1200, 900, 600, 900, 1800],
  );
  assert.deepEqual(
    [
      m.line,
      m.glow,
      m.width,
      m.blur,
      m.alpha,
      m.mask,
      m.low,
      m.high,
      m.satellite,
      m.street,
      m.edge,
      m.hover,
      m.selected,
      m.hit,
      m.bed,
      m.area,
      m.layer,
    ],
    [3, "#25C1AC", 13, 11, 0.8, "#07131f", 14, 16, 0.62, 0.3, 2, 4, 4.5, 3, 0.5, 0.3, 500],
  );
  assert.equal(ease(0.5), 0.875);
  assert.deepEqual(padding(true, true, false), { top: 70, bottom: 440, left: 10, right: 10 });
  assert.equal(padding(true, false, false).bottom, 150);
  assert.deepEqual(padding(false, true, true), { top: 60, bottom: 90, left: 330, right: 400 });
  assert.deepEqual(padding(false, false, false), { top: 60, bottom: 90, left: 30, right: 40 });
});
test("approved badges, trees, rings, drop and marker CSS", () => {
  assert.deepEqual(
    [
      m.disk,
      m.badge,
      m.zoneRatio,
      m.controllerRatio,
      m.otherRatio,
      m.zoom,
      m.scale,
      m.full,
      m.dim,
      m.dimTime,
      m.treeOpacity,
      m.treeMin,
      m.r1,
      m.treeMax,
      m.r2,
      m.k,
      m.stroke,
      m.green,
    ],
    [42, 64, 2.2, 1.35, 1.9, 15.5, 0.62, 18, 0.16, 350, 0.92, 15, 2.5, 18, 6.6, 0.72, 0.6, "#7cc242"],
  );
  assert.deepEqual(m.ring, [70, 3, 0.8, 2.1, 2000, 1000]);
  assert.deepEqual(m.property, [50, 600, 70, 1.12]);
  assert.deepEqual(m.work, [38, 2.5, 1700, 60, 550, 80, 1.16]);
  const css = readFileSync(new URL("../app/src/styles/map.css", import.meta.url), "utf8").replace(/\s/g, "");
  for (const s of [
    "mpulse2s",
    "animation-delay:1s",
    "scale(1.16)",
    "scale(1.12)",
    "translateY(-60px)",
    "translateX(-340px)",
    "translateY(130px)",
  ])
    assert.ok(css.includes(s), s);
});
test("Denver midnight, deep links, reduced motion and days", () => {
  const last = date(new Date("2026-12-26T06:59:59Z")),
    today = date(new Date("2026-12-26T07:00:00Z"));
  assert.notEqual(last, today);
  for (const key of ["view", "wo", "item"])
    assert.equal(daily(new URLSearchParams(key + "=a"), last, false, today), false);
  assert.equal(daily(new URLSearchParams(), last, true, today), false);
  assert.equal(daily(new URLSearchParams(), today, false, today), false);
  assert.equal(daily(new URLSearchParams(), last, false, today), true);
});
test("index joins preserve unmatched features and honor moved pins", () => {
  const scene = join(data, new Map([["a", [{ geometry: point }, { geometry: point }]]]));
  assert.equal(scene.collections.points[0].properties.id, "");
  assert.deepEqual(scene.geometry.get("i").coordinates, [-105, 40]);
  assert.equal(scene.collections.points.length, 2);
});
test("no shape, broken shapes and invalid collections", () => {
  assert.throws(() => features(null));
  assert.equal(usable({ type: "MultiPolygon", coordinates: [[]] }), false);
  assert.equal(usable({ type: "Point", coordinates: [-200, 40] }), false);
  const scene = join(data, new Map([["a", [{}, {}]]]));
  assert.equal(scene.collections.points.length, 1);
  assert.deepEqual(join(inventory({ ...data, items: [{ ...i, feature: null }] }), new Map()).extent, [
    [-105, 40],
  ]);
});
test("polygon holes ignored, multi polygons, disconnected outlines and open lines", () => {
  const gs = [
    { type: "Polygon", coordinates: [ring, ring] },
    { type: "MultiPolygon", coordinates: [[ring], [ring]] },
    {
      type: "LineString",
      coordinates: [
        [0, 0],
        [1, 1],
      ],
    },
  ];
  assert.equal(outline(gs).holes.length, 3);
  assert.equal(outline(gs).lines.length, 4);
  assert.deepEqual(coords(gs[1]), [...ring, ...ring]);
  assert.equal(outline([]).holes.length, 0);
});
test("close only within 15 m", () => {
  const lines = [0.00013, 0.00014].map((x) => ({
    type: "LineString",
    coordinates: [
      [0, 0],
      [1, 1],
      [x, 0],
    ],
  }));
  const b = outline(lines);
  assert.equal(b.holes.length, 1);
  assert.deepEqual(b.lines[0].at(-1), [0, 0]);
  assert.equal(b.lines[1].length, 3);
});
test("irrigation only, hidden and empty Overview", () => {
  const scene = join(data, new Map());
  assert.deepEqual([...defaults(data, scene)], ["a"]);
  assert.deepEqual(
    tiles(data).map((t) => t.key),
    ["irrigation"],
  );
  const hidden = inventory({ ...data, layers: [{ ...layer, isEnabled: false }] });
  assert.equal(hidden.items.length, 0);
  assert.deepEqual(tiles(hidden), []);
});
test("raster configuration shared by both styles", () => {
  for (const [kind, id] of [
    ["satellite", "satellite-streets-v12"],
    ["street", "light-v11"],
  ]) {
    const style = basemapStyle("a b", kind);
    assert.equal(style.sources.basemap.tileSize, 512);
    assert.deepEqual(style.sources.basemap.tiles, basemapTiles("a b", kind));
    assert.ok(style.sources.basemap.tiles[0].endsWith(id + "/tiles/512/{z}/{x}/{y}@2x?access_token=a%20b"));
  }
});
const { tileLoader, blankTile } = await import("../app/src/map/imagery.ts");
for (const cause of ["http", "network", "decode"])
  test(`satellite ${cause} failure supplies a valid transparent texture and stops requests`, async () => {
    let requests = 0,
      errors = 0;
    const load = tileLoader(
      "fake",
      "satellite",
      () => errors++,
      async (url) => {
        requests++;
        assert.match(url, /satellite-streets-v12\/tiles\/512\/16\/1\/[23]@2x/);
        if (cause === "network") throw Error("offline");
        return new Response("bad image", { status: cause === "http" ? 503 : 200 });
      },
      async () => {
        throw Error("bad image");
      },
    );
    for (let i = 0; i < 3; i++) {
      const { data } = await load({ url: `mpimage1://16/1/${i + 2}` }, new AbortController());
      assert.deepEqual(data, blankTile());
      const b = Buffer.from(data);
      assert.equal(b.toString("ascii", 1, 4), "PNG");
      assert.equal(b.readUInt32BE(16), 1);
      assert.equal(b.readUInt32BE(20), 1);
      const { inflateSync } = await import("node:zlib");
      assert.deepEqual(inflateSync(b.subarray(41, 41 + b.readUInt32BE(33))), Buffer.alloc(5));
    }
    assert.equal(requests, 4);
    assert.equal(errors, 1);
  });
test("aborted tiles do not disable imagery", async () => {
  const abort = new AbortController();
  abort.abort();
  let errors = 0;
  const load = tileLoader(
    "fake",
    "street",
    () => errors++,
    async () => {
      throw Error("cancelled");
    },
  );
  await assert.rejects(load({ url: "mpimage2://17/2/3" }, abort));
  assert.equal(errors, 0);
});
test("503 hides only imagery and preserves the filled shape, outline, glow and shadow cutout", async () => {
  const { setup, draw, show, line, shadow } = await import("../app/src/map/engine.ts");
  const { hidePictures } = await import("../app/src/map/imagery.ts");
  const sources = new Map(),
    layers = [{ id: "pictures", layout: {} }];
  const map = {
    addSource(id, s) {
      sources.set(id, {
        ...s,
        setData(value) {
          this.data = value;
        },
      });
    },
    getSource: (id) => sources.get(id),
    addLayer(l, before) {
      layers.splice(before ? layers.findIndex((a) => a.id === before) : layers.length, 0, l);
    },
    getLayer: (id) => layers.find((a) => a.id === id),
    getStyle: () => ({ layers }),
    setLayoutProperty(id, key, v) {
      this.getLayer(id).layout[key] = v;
    },
    setPaintProperty(id, key, v) {
      this.getLayer(id).paint[key] = v;
    },
  };
  const parcel = { id: "lawn", layerKey: "community", subLayerKey: "bluegrass_area", isEnabled: true };
  const d = inventory({
    can: { edit: false },
    items: [],
    layers: [parcel, { id: "boundary", layerKey: "outline", isEnabled: true }],
  });
  const polygon = (coordinates) => [
    { type: "Feature", geometry: { type: "Polygon", coordinates: [coordinates] } },
  ];
  const lawn = ring.map(([x, y]) => [x / 2, y / 2]);
  const scene = join(
    d,
    new Map([
      ["boundary", polygon(ring)],
      ["lawn", polygon(lawn)],
    ]),
  );
  setup(map);
  draw(map, scene, d, false);
  show(map, d, new Set(["lawn"]), true, "");
  line(map, scene.border.lines);
  shadow(map, "satellite", true);
  const load = tileLoader(
    "fake",
    "satellite",
    () => hidePictures(map),
    async () => new Response(null, { status: 503 }),
  );
  assert.deepEqual((await load({ url: "mpimage2://16/1/2" }, new AbortController())).data, blankTile());
  assert.equal(map.getLayer("pictures").layout.visibility, undefined);
  await load({ url: "mpimage2://16/1/3" }, new AbortController());
  assert.equal(map.getLayer("pictures").layout.visibility, "none");
  assert.deepEqual(
    layers.map((l) => l.id),
    ["pictures", "mask", "areas:lawn-fill", "areas:lawn", "glow", "outline"],
  );
  assert.equal(map.getLayer("areas:lawn-fill").paint["fill-opacity"], 0.3);
  assert.deepEqual(sources.get("areas").data.features[0].geometry.coordinates, [lawn]);
  assert.deepEqual(sources.get("outline").data.features[0].geometry.coordinates, ring);
  assert.deepEqual(sources.get("mask").data.features[0].geometry.coordinates[1], ring);
  assert.deepEqual(map.getLayer("mask").paint["fill-opacity"], [
    "interpolate",
    ["linear"],
    ["zoom"],
    14,
    0,
    16,
    0.62,
  ]);
  assert.equal(map.getLayer("outline").paint["line-opacity"], 1);
  assert.equal(map.getLayer("glow").paint["line-opacity"], 0.8);
});
test("a transient satellite failure retries and does not disable other tiles", async () => {
  let calls = 0,
    failed = 0;
  const bitmap = { width: 512, height: 512 };
  const load = tileLoader(
    "fake",
    "satellite",
    () => failed++,
    async () => new Response(null, { status: ++calls === 2 ? 200 : 503 }),
    async () => bitmap,
  );
  const tile = (x) => load({ url: `mpimage5://16/${x}/1` }, new AbortController());
  assert.equal((await tile(1)).data, bitmap);
  assert.equal(calls, 2);
  await tile(2);
  await tile(3);
  assert.equal(failed, 0);
});
