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
export {Services} from './app/src/map/views/Services';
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
const { Water, Snow, Trees, Work, Services, Dock, water, treeGroups } = mod.exports;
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
test("service display never prints a price and only editors can set coverage", () => {
  const c = {
    id: "c",
    services: [{ id: "s", name: "Mowing", windows: [{ state: "overdue" }], covers: [] }],
    summary: { countedTotal: 1, done: 0 },
    rates: [{ label: "Hidden rate", amountCents: 98765 }],
  };
  const html = (canEdit) => render(Services, { contracts: [{ ...c, canEdit }], active: "s" });
  assert.match(html(true), /set-coverage/);
  assert.match(html(false), /Overdue/);
  assert.match(html(false), /isn&#x27;t set yet/);
  assert.doesNotMatch(html(false), /set-coverage/);
  assert.doesNotMatch(html(true), /Hidden rate|98765/);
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
