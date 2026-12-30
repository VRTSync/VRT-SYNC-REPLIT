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
    [
      10,
      21,
      1.3,
      true,
      0,
      0,
      1100,
      0.06,
      0.04,
      1300,
      18.5,
      9000,
      18.2,
      17.3,
      18.4,
      18.7,
      900,
      900,
      500,
      1500,
    ],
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
  assert.deepEqual(padding(true, true, false), { top: 26, bottom: 456, left: 12, right: 12 });
  assert.equal(padding(true, false, false).bottom, 112);
  assert.equal(padding(true, false, true).bottom, 300);
  assert.equal(padding(true, true, false, false, false, 500).bottom, 326);
  assert.deepEqual(padding(false, true, true), { top: 60, bottom: 112, left: 330, right: 400 });
  assert.deepEqual(padding(false, false, false), { top: 60, bottom: 112, left: 30, right: 40 });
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
    [
      "pictures",
      "mask",
      "areas:lawn-fill",
      "areas:lawn",
      "road",
      "cover-fill",
      "cover-edge",
      "cover-point",
      "glow",
      "outline",
    ],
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
const { treeKind, treeGroups } = await import("../app/src/map/trees.ts");
const { water } = await import("../app/src/map/water.ts");
const { route } = await import("../app/src/map/player.ts");
const { calendar, jobs } = await import("../app/src/map/year.ts");
const { snowTotals } = await import("../app/src/map/data.ts");
for (const [expected, spellings] of Object.entries({
  "Ponderosa pine": ["ponderosa", " PONDEROSA   pine 11"],
  Spruce: ["blue spruce", "colorado blue spruce"],
  Crabapple: ["crab apple", "crab Apple"],
  Honeylocust: ["honey locust", "honeylocust", "locust"],
  Linden: ["little leaf", "little leaf linden", "american linden"],
  "Black walnut": ["black walnu"],
  "Purple leaf plum": ["purple plum", "purple leaf plum"],
  Hackberry: ["hack berry", "hackberry"],
  Pear: ["bradford pear"],
  "Horse chestnut": ["horse chestnut"],
  Apple: ["apple tree"],
  Oak: ["bur oak"],
  Ash: ["ash", "white ash"],
  Sumac: ["sumac"],
  "Not recorded": ["untitled placemark", ""],
  Flash: ["flash"],
  Maple: ["red maple"],
  Elm: ["elm"],
  Pine: ["pine"],
  Mulberry: ["mulberry"],
  Hawthorn: ["hawthorn"],
  Aspen: ["aspen"],
  Lilac: ["lilac"],
  Apricot: ["apricot"],
}))
  for (const s of spellings)
    test("tree grouping: " + (s || "empty"), () => {
      assert.equal(treeKind("", s), expected);
      assert.equal(treeKind("spruce", s), "Spruce");
    });
test("tree counts and sparse choices", () => {
  const trees = Array.from({ length: 318 }, (_, n) => ({
    subLayerKey: "tree",
    props: {},
    name: n % 2 ? "blue spruce" : "oak",
  }));
  const g = treeGroups(trees, "Kind");
  assert.equal(
    g.rows.reduce((n, r) => n + r.list.length, 0),
    318,
  );
  assert.deepEqual(g.choices, ["Kind"]);
  trees[10].props = { heightFt: "10", condition: "Fair" };
  assert.equal(treeGroups(trees, "Size").worth.length, 1);
  assert.equal(treeGroups(trees, "Kind").choices.length, 3);
});
test("controller colors reserve later valid colors and split boxes by reference", () => {
  const cs = Array.from({ length: 10 }, (_, n) => ({
    id: String(n),
    subLayerKey: "controller",
    props: { controllerColor: ["#999999", "#ffa726", "#FFA726", "invalid", "#123"][n] },
  }));
  const zs = ["a", "a", "b", "missing", ""].map((ref, n) => ({
    ...i,
    id: "z" + n,
    props: { controllerFeatureRef: ref, controllerKey: "a", valveBoxRef: "shared" },
  }));
  const w = water(
    [...cs, ...zs],
    new Map([
      ["a", cs[0]],
      ["b", cs[1]],
    ]),
  );
  assert.equal(w.colors.get("1"), "#ffa726");
  assert.equal(w.colors.get("4"), "#112233");
  assert.equal(new Set(w.colors.values()).size, 10);
  assert.deepEqual(w.children(), zs.slice(3));
  assert.equal(w.boxByZone.get("z0").length, 2);
  assert.equal(w.boxByZone.get("z2").length, 1);
});
test("Denver year boundaries and Jan/Feb previous year", () => {
  assert.deepEqual(calendar(new Date("2027-01-01T06:59Z")), { year: 2026, month: 12, first: 2026 });
  assert.deepEqual(calendar(new Date("2027-01-01T07:00Z")), { year: 2027, month: 1, first: 2026 });
  assert.equal(calendar(new Date("2027-03-01T06:59Z")).first, 2026);
  assert.equal(calendar(new Date("2027-03-01T07:00Z")).first, 2027);
});
test("replay counts actual completions and preserves absent coverage", () => {
  const s = { windows: [{ state: "done", completion: { completedOn: "2026-01-02" } }] };
  const list = jobs(2026, [{ finishedOn: "2025-05-03" }, { finishedOn: "2026-12-02" }], [{ services: [s] }]);
  assert.deepEqual(
    list.map((i) => i.month),
    [0, 11],
  );
  assert.equal(list[0].covers, undefined);
});
test("snow geometry only contributes area, no invented asset", () => {
  const d = inventory({
    layers: [{ ...layer, layerKey: "snow", subLayerKey: "hand_shovel" }],
    can: {},
    items: [],
  });
  const scene = join(
    d,
    new Map([
      [
        "a",
        [
          {
            geometry: {
              type: "Polygon",
              coordinates: [
                [
                  [0, 0],
                  [0.001, 0],
                  [0.001, 0.001],
                  [0, 0.001],
                  [0, 0],
                ],
              ],
            },
          },
        ],
      ],
    ]),
  );
  assert.equal(snowTotals(d, scene).get("hand_shovel").area, 133089);
  assert.equal(d.items.length, 0);
});
test("truck travels by distance and never connects separate lines", () => {
  const path = route([
    [
      [0, 0],
      [0.003, 0],
    ],
    [
      [1, 1],
      [1, 1.001],
    ],
  ]);
  assert.ok(Math.abs(path.ms - 4378) < 5);
  assert.ok(Math.abs(path.at(0.5).point[0] - 0.002) < 1e-8);
  assert.equal(path.at(1).parts.length, 2);
  assert.equal(
    route([
      [
        [0, 0],
        [0.1, 0],
      ],
    ]).ms,
    11000,
  );
  assert.equal(
    route([
      [
        [0, 0],
        [0.0001, 0],
      ],
    ]).ms,
    2000,
  );
});
test("matched zone imports provide missing details but cannot override edits or order", async () => {
  const { withDetails } = await import("../app/src/map/data.ts");
  const items = [{ ...i, props: { zoneNumber: "5" } }];
  const d = withDetails(
    { ...data, items },
    new Map([["a", [{}, { properties: { zoneNumber: 3, controllerFeatureRef: "ref", clearOrder: 1 } }]]]),
  );
  assert.deepEqual(d.items[0].props, { zoneNumber: "5", controllerFeatureRef: "ref" });
});
test("all views keep the mask and use the motion guide paint values", async () => {
  const { setup, draw, grow, show, shadow, coverage } = await import("../app/src/map/engine.ts");
  const sources = new Map(),
    layers = [];
  const map = {
    addSource(id, s) {
      sources.set(id, {
        ...s,
        setData(data) {
          this.data = data;
        },
      });
    },
    getSource: (id) => sources.get(id),
    getStyle: () => ({ layers }),
    getLayer: (id) => layers.find((l) => l.id === id),
    addLayer(l, before) {
      layers.splice(before ? layers.findIndex((a) => a.id === before) : layers.length, 0, l);
    },
    setPaintProperty(id, k, v) {
      this.getLayer(id).paint[k] = v;
    },
    setFilter(id, f) {
      this.getLayer(id).filter = f;
    },
    hasImage: () => true,
  };
  const ls = ["tree", "controller", "zone", "plow", "hand_shovel"].map((id) => ({
    id,
    subLayerKey: id,
    layerKey: id === "tree" ? "trees" : id === "plow" || id === "hand_shovel" ? "snow" : "irrigation",
    isEnabled: true,
  }));
  const items = ls.map((l) => ({
    ...i,
    ...l,
    name: l.id,
    type: l.id,
    feature: { layerId: l.id, index: 0 },
    props: { species: "spruce", controllerFeatureRef: "auto_0" },
  }));
  const d = inventory({ layers: ls, items, can: {} });
  const scene = join(
    d,
    new Map(
      ls.map((l) => [
        l.id,
        [{ geometry: l.layerKey === "snow" ? { type: "Polygon", coordinates: [ring] } : point }],
      ]),
    ),
  );
  setup(map);
  draw(map, scene, d, false);
  const all = new Set(ls.map((l) => l.id));
  const paint = (id) => map.getLayer(id).paint;
  for (const view of ["Overview", "Community", "Irrigation", "Trees", "Snow", "Work"]) {
    show(map, d, all, false, "controller", view, treeGroups(items, "Kind").rows, "Spruce", view === "Snow");
    grow(map, 1, view === "Trees");
    for (const style of ["satellite", "street"]) {
      shadow(map, style, true);
      assert.deepEqual(paint("mask")["fill-opacity"], [
        "interpolate",
        ["linear"],
        ["zoom"],
        14,
        0,
        16,
        style === "satellite" ? 0.62 : 0.3,
      ]);
      assert.equal(paint("outline")["line-opacity"], 0);
    }
    assert.equal(paint("trees:tree")["circle-stroke-width"], view === "Trees" ? 1.5 : 0.6);
    assert.equal(paint("trees:tree")["circle-radius"].at(-1), 6.6 * (view === "Trees" ? 1.1 : 0.72));
    if (view === "Irrigation") {
      assert.equal(paint("points:zone")["icon-opacity-transition"].duration, 350);
      assert.equal(paint("points:zone")["icon-opacity"].at(-1), 0.16);
    }
    if (view === "Snow") {
      assert.equal(paint("areas:plow-fill")["fill-opacity"], 0.28);
      assert.equal(paint("areas:hand_shovel-fill")["fill-opacity"], 0.8);
    }
  }
  coverage(map, scene, new Map([["tree", "#22c55e"]]));
  assert.equal(sources.get("coverage").data.features.length, 1);
  assert.equal(paint("cover-edge")["line-width"], 4);
  assert.equal(paint("cover-point")["circle-radius"], 20);
  assert.deepEqual(m.year, [1150, 500, 2.5]);
  assert.equal(m.step, 1500);
});
test("year review includes seasonal visits once, including contracts that ended in summer", async () => {
  const { yearSchedules } = await import("../app/src/map/year.ts");
  const requests = [];
  const contract = {
    id: "season",
    services: [
      {
        name: "Summer service",
        covers: ["landscape_bed"],
        windows: [{ completion: { id: "june", completedOn: "2025-06-03" } }],
      },
    ],
  };
  const read = async (day) => {
    requests.push(day);
    return day >= "2025-04-10" && day <= "2025-07-15" ? [contract] : [];
  };
  const list = jobs(2025, [], await yearSchedules(2025, 12, read));
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].covers, ["landscape_bed"]);
  assert.equal(list[0].month, 5);
  assert.equal(requests.length, 12);
  requests.length = 0;
  await yearSchedules(2026, 2, read);
  assert.deepEqual(requests, ["2026-01-01", "2026-02-01"]);
});

test("shapes from Google Earth, with heights, land in the same place as flat ones", async () => {
  const { bounds } = await import("../app/src/map/data.ts");
  const { target } = await import("../app/src/map/engine.ts");
  const up = (c) => (typeof c[0] === "number" ? [...c, 0] : c.map(up));
  const flat = [
    { type: "Point", coordinates: [-105, 39] },
    { type: "LineString", coordinates: ring.slice(0, 3) },
    { type: "Polygon", coordinates: [ring] },
    { type: "MultiPolygon", coordinates: [[ring], [ring]] },
  ];
  for (const geometry of flat) {
    const tall = { ...geometry, coordinates: up(geometry.coordinates) };
    assert.deepEqual(coords(tall), coords(geometry));
    assert.deepEqual(features({ type: "Feature", properties: {}, geometry: tall })[0].geometry, geometry);
    assert.ok(bounds(coords(tall)).center.every(Number.isFinite));
  }
  assert.deepEqual(features({ type: "FeatureCollection", features: [null, { type: "Feature", geometry: null }] }).length, 2);
  const lawn = { id: "z", subLayerKey: "bluegrass_area", props: {}, sqFt: 10, lat: null, lng: null };
  const { ps, anchor } = target(lawn, { geometry: new Map([["z", { type: "Polygon", coordinates: [up(ring)] }]]) }, []);
  assert.deepEqual(ps, ring);
  assert.deepEqual(anchor, [0.5, 0.5]);
});
