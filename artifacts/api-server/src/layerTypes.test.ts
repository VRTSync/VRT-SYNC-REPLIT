import { after, before, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import { assets, assetProperties, assetTypes, communities, hubCategory, serviceCategoryEnum } from "@workspace/db";
import { LAYER_GROUPS, WORK_CATEGORIES } from "@workspace/layer-colors";
import { db, pool } from "./db";
import { syncAssetsFromLayer } from "./assetSync";
import { defaultColor } from "./assetTypeCache";
import { validateLayerGeoJSON } from "./layerValidation";
import { CANONICAL_LAYER_HIERARCHY } from "./layerKeys";
import * as storage from "./storage";

const community = randomUUID();
before(async () => {
  await db.insert(communities).values({ id: community, name: "Layer types" });
});
after(async () => {
  await db.delete(communities).where(eq(communities.id, community));
  await pool.end();
});
const square = { type: "Polygon", coordinates: [[[-105, 40], [-104.999, 40], [-104.999, 40.001], [-105, 40.001], [-105, 40]]] };
const file = (properties: object) =>
  JSON.stringify({ type: "FeatureCollection", features: [{ type: "Feature", id: "one", properties, geometry: square }] });

it("work categories are the same list in the database, the API and the shared groups", () => {
  assert.deepEqual([...serviceCategoryEnum.enumValues].sort(), [...WORK_CATEGORIES].sort());
  assert.deepEqual([...hubCategory.options].sort(), [...WORK_CATEGORIES].sort());
});

it("every type belongs to a group, and running the migration again changes nothing", async () => {
  const snapshot = () => db.select().from(assetTypes).orderBy(assetTypes.key);
  const rows = await snapshot();
  const groups = new Set<string>([...LAYER_GROUPS.map((g) => g.key), "outline"]);
  for (const [key, subs] of Object.entries(CANONICAL_LAYER_HIERARCHY)) {
    assert.ok(groups.has(key), key);
    if (["buildings", "pavement", "amenities", "site"].includes(key))
      for (const sub of subs) assert.ok(rows.some((r) => r.layerKey === key && r.subLayerKey === sub && r.color), sub);
  }
  const annual = rows.find((r) => r.key === "annual_bed");
  assert.equal(annual?.layerKey, "community");
  assert.deepEqual(annual?.allowedGeometry, ["polygon", "point"]);
  assert.equal(rows.find((r) => r.key === "pet_station")?.layerKey, "community");
  const migration = readFileSync(new URL("../../../lib/db/migrations/0037_layer_groups.sql", import.meta.url), "utf8");
  for (const statement of migration.split("--> statement-breakpoint")) await db.execute(sql.raw(statement));
  assert.deepEqual(await snapshot(), rows);
});

it("a building file brings its unit numbers, and numbers typed in the app win", async () => {
  const layer = await storage.createMapLayer({
    communityId: community, layerKey: "buildings", subLayerKey: "building", displayName: "x.kml",
    sourceFormat: "geojson", geojsonData: file({ name: "Building 1", units: "101-108" }),
  });
  const sync = (data: string) => syncAssetsFromLayer(community, layer.id, "buildings", "building", data);
  await sync(file({ name: "Building 1", units: "101-108" }));
  const [building] = await db.select().from(assets).where(eq(assets.mapLayerId, layer.id));
  const units = async () =>
    (await db.select().from(assetProperties).where(eq(assetProperties.assetId, building.id))).find((p) => p.key === "units")?.value;
  assert.equal(await units(), "101-108");
  await storage.upsertAssetProperties(building.id, [{ key: "units", value: "101-110" }]);
  await sync(file({ name: "Building 1", units: "101-108" }));
  assert.equal(await units(), "101-110");
});

it("types use their own color, and allowed shapes give no false warnings", async () => {
  assert.equal(await defaultColor("amenities", "pool", 7), "#22d3ee");
  assert.equal(await defaultColor("community", "annual_bed", 7), "#d946ef");
  const check = (allowedGeometry: string[]) =>
    validateLayerGeoJSON(JSON.parse(file({})), { layerKey: "buildings", subLayerKey: "building", allowedGeometry }).warnings;
  assert.deepEqual(check(["polygon", "point"]), []);
  assert.equal(check(["point"]).length, 1);
});
