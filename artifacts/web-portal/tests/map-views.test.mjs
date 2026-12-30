import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
const require = createRequire(import.meta.url);
const bundle = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
export {Water} from './app/src/map/views/Water';
export {Snow} from './app/src/map/views/Snow';
export {Work} from './app/src/map/views/Work';
export {Trees} from './app/src/map/views/Trees';
export {Community, communityRows} from './app/src/map/views/Community';
export {Dock} from './app/src/map/Dock';
export {water} from './app/src/map/water';
export {treeGroups} from './app/src/map/trees';`,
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
const { Water, Snow, Trees, Work, Community, communityRows, Dock, water, treeGroups } = mod.exports;
const render = (component, props) => renderToStaticMarkup(createElement(component, props));
test("sparse water lists unassigned zones without an empty player", () => {
  const items = [{ id: "zone", subLayerKey: "zone", layerKey: "irrigation", props: {} }];
  const html = render(Water, { items, model: water(items, new Map()) });
  assert.match(html, /No controller on file/);
  assert.match(html, />\?</);
  assert.doesNotMatch(html, /play-water/);
});
test("snow controls rely on staff capability and a recorded order", () => {
  const items = [{ id: "plow", name: "Drive", subLayerKey: "plow", props: {} }],
    totals = new Map([["plow", { count: 1, area: 2350 }]]);
  const html = (staff) => render(Snow, { items, totals, staff, canPlay: true });
  assert.match(html(true), /Set the order/);
  assert.match(html(false), /2,350/);
  assert.doesNotMatch(html(false), /Set the order/);
  assert.doesNotMatch(html(true), /Play the route/);
  items[0].props.clearOrder = "1";
  assert.match(html(false), /Play the route/);
});
test("Community holds everything on the grounds that isn't irrigation, trees or snow", () => {
  const layer = (id, layerKey, subLayerKey) => ({ id, layerKey, subLayerKey, isEnabled: true });
  const layers = [
    layer("l1", "community", "bluegrass_area"), layer("l2", "community", "bluegrass_area"), layer("p", "community", "pet_station"),
    layer("pool", "amenities", "pool"), layer("empty", "pavement", "asphalt"), layer("z", "irrigation", "zone"),
    layer("t", "trees", "tree"), layer("old", "community", "tree"), layer("s", "snow", "plow"), layer("o", "outline", "community_boundary"),
  ];
  const items = [{ id: "a", sqFt: 1000 }, { id: "b", sqFt: 500 }];
  const data = { layers, items, ids: new Map([["a", "l1"], ["b", "l2"]]) };
  const scene = { counts: new Map(layers.filter((l) => l.id !== "empty").map((l) => [l.id, 1])) };
  const rows = communityRows(data, scene);
  assert.deepEqual(rows.map((r) => [r.key, r.group, r.ids.length, r.area]).sort(), [
    ["bluegrass_area", "Landscape", 2, 1500], ["pet_station", "Site items", 1, 0], ["pool", "Amenities", 1, 0],
  ]);
  const html = render(Community, { rows, filter: "pool" });
  assert.match(html, /1,500 sq ft/);
  assert.match(html, /Landscape.*Amenities.*Site items/s);
  assert.match(html, /aria-pressed="true" data-testid="community-pool"/);
});
test("the bar shows the names people know", () => {
  const html = render(Dock, { views: ["Overview", "Community", "Irrigation", "Trees", "Snow", "Work"], active: "Overview" });
  assert.equal(html.match(/<button/g).length, 6);
  assert.doesNotMatch(html, /Water|Services/);
});
test("tree controls depend on observed details", () => {
  const html = (props) =>
    render(Trees, { model: treeGroups([{ name: "Pine", subLayerKey: "tree", props }], "Kind"), by: "Kind" });
  assert.doesNotMatch(html({}), /tree-by|Worth a look/);
  assert.match(html({ condition: "Fair" }), /Worth a look/);
  assert.match(html({ trunkIn: "7" }), /tree-by-Size/);
});
test("crew features off uses the SyncHub message, one view hides the bar", () => {
  assert.match(render(Work, { off: true, company: "Example" }), /state-crew-features-off/);
  assert.equal(render(Dock, { views: ["Overview"] }), "");
});
