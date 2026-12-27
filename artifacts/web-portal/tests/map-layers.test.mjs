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
export {units, rank, inventory, preferred} from './app/src/map/data';
export {group, label, layerName, color, learn} from './app/src/map/kinds';
export {typeKey} from './app/src/map/panels/LayerTypes';
export {CategoryIcon} from './app/src/synchub/CategoryTile';
export * from '@workspace/layer-colors';`,
  },
  write: false,
  platform: "node",
  format: "cjs",
  external: ["react", "react-dom", "react/jsx-runtime", "@tanstack/react-query"],
  jsx: "automatic",
  bundle: true,
});
const mod = { exports: {} };
new Function("module", "exports", "require", bundle.outputFiles[0].text)(mod, mod.exports, require);
const m = mod.exports;

test("eight groups, one order, and a work category and icon for each", () => {
  assert.deepEqual(
    m.LAYER_GROUPS.map((g) => g.label),
    ["Landscape", "Trees", "Irrigation", "Snow", "Buildings", "Pavement", "Amenities", "Site items"],
  );
  assert.equal(new Set(m.WORK_CATEGORIES).size, 8);
  for (const category of m.WORK_CATEGORIES) {
    const icon = m.CategoryIcon({ category });
    assert.ok(category === "landscape" || icon.props.children, category);
  }
  const css = readFileSync("app/src/styles/synchub.css", "utf8");
  for (const category of m.WORK_CATEGORIES) assert.ok(css.includes(".cat-" + category + " "), category);
});
test("pet stations are site items without moving where they are stored", () => {
  assert.equal(m.group({ layerKey: "community", subLayerKey: "pet_station" }).key, "site");
  assert.equal(m.group({ layerKey: "community", subLayerKey: "annual_bed" }).key, "community");
  assert.equal(m.group({ layerKey: "community", subLayerKey: "native_area" }).label, "Landscape");
});
test("unit numbers read as ranges, lists or both", () => {
  const units = (text) => m.units({ props: { units: text } });
  assert.deepEqual(units("201-204, 301"), ["201", "202", "203", "204", "301"]);
  assert.deepEqual(units("A1; B2, 201 to 202"), ["A1", "B2", "201", "202"]);
  assert.deepEqual(units("001-003"), ["001", "002", "003"]);
  assert.deepEqual(units("208-201"), ["208-201"]);
  assert.deepEqual(units("1-99999"), ["1-99999"]);
  assert.deepEqual(m.units({ props: {} }), []);
});
test("ground shapes sit under buildings, buildings under snow routes", () => {
  const order = ["asphalt", "bluegrass_area", "landscape_bed", "annual_bed", "garage", "building", "pool", "plow"];
  const ranks = order.map(m.rank);
  assert.deepEqual([...ranks].sort((a, b) => a - b), ranks);
  assert.equal(m.rank("ev_station_area"), m.rank("anything_new"));
});
test("a type added by staff brings its own name and color", () => {
  m.learn([{ key: "ev_charger", label: "EV charger", layerKey: "site", subLayerKey: "ev_charger", color: "#123456" }]);
  assert.equal(m.label("ev_charger"), "EV charger");
  assert.equal(m.layerName("ev_charger"), "EV charger");
  assert.equal(m.color("ev_charger"), "#123456");
  assert.equal(m.color("ev_charger", "#abcdef"), "#abcdef");
  assert.equal(m.layerName("native_area"), "Native grass");
  assert.equal(m.layerName("annual_bed"), "Annual beds / planters");
  assert.equal(m.typeKey(" 2nd EV-Charger! "), "nd_ev_charger");
});
test("the new groups wait for someone to switch them on", () => {
  for (const type of ["building", "asphalt", "pool", "dumpster", "pet_station"]) assert.ok(!m.preferred.includes(type));
  assert.ok(m.preferred.includes("annual_bed") && m.preferred.includes("native_area"));
});
