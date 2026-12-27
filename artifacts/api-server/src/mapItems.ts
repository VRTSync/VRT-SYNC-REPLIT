import { and, count, eq } from "drizzle-orm";
import {
  assets,
  assetProperties,
  assetTypes,
  communities,
  companies,
  mapLayers,
  mapSuggestions,
  type MapLayer,
} from "@workspace/db";
import { db } from "./db";
import * as policy from "./policy";
import { computeAreaSqFt, extractFeatureId, missingRequiredKeys } from "./assetSync";

// Keep archived and named items in the sequence, including on detail reads.
export async function namedAssets(database: Pick<typeof db, "select">, communityId: string) {
  const rows = await database
    .select({
      id: assets.id,
      type: assets.assetType,
      label: assets.label,
      archived: assets.isArchived,
      lat: assets.latitude,
      lng: assets.longitude,
      updatedAt: assets.updatedAt,
      layerId: assets.mapLayerId,
      ref: assets.featureRef,
      typeLabel: assetTypes.label,
      layerKey: assetTypes.layerKey,
      subLayerKey: assetTypes.subLayerKey,
      required: assetTypes.requiredKeys,
    })
    .from(assets)
    .innerJoin(assetTypes, eq(assetTypes.key, assets.assetType))
    .where(eq(assets.communityId, communityId))
    .orderBy(assets.createdAt, assets.id);
  const counts = new Map<string, number>();
  return new Map(
    rows.map(({ label, typeLabel, ...r }) => {
      const n = (counts.get(r.type) ?? 0) + 1;
      counts.set(r.type, n);
      const prefix =
        r.type === "bluegrass_area" ? "Lawn" : r.type === "landscape_bed" ? "Landscape bed" : r.type === "annual_bed" ? "Annual bed" : typeLabel;
      const named = !!label.trim() && !/^untitled/i.test(label.trim());
      return [r.id, { ...r, named, name: named ? label.trim() : `${prefix} ${n}` }];
    }),
  );
}

export async function activeAsset(tx: Pick<typeof db, "select">, communityId: string, id: string) {
  const [row] = await tx
    .select({ id: assets.id })
    .from(assets)
    .where(and(eq(assets.id, id), eq(assets.communityId, communityId), eq(assets.isArchived, false)))
    .for("share");
  return row && (await namedAssets(tx, communityId)).get(id);
}

type References = Map<string, { index: number; area: number | null }>;
const cache = new Map<string, { stamp: string; refs: References }>();
function references(layer: MapLayer) {
  const stamp = `${layer.version}:${+layer.updatedAt}`;
  const hit = cache.get(layer.id);
  if (hit?.stamp === stamp) return hit.refs;
  const refs: References = new Map();
  if (layer.geojsonData) {
    let data;
    try {
      data = JSON.parse(layer.geojsonData);
    } catch {
      // Legacy invalid geometry must not hide other layers or an asset's saved point.
      console.warn("Invalid map layer geometry", layer.id);
    }
    const features = data?.type === "Feature" ? [data] : Array.isArray(data?.features) ? data.features : [];
    for (const [index, feature] of features.entries()) {
      if (!feature) continue;
      const ref = extractFeatureId(feature, index);
      if (refs.has(ref)) continue;
      const area = computeAreaSqFt(feature);
      refs.set(ref, { index, area: Number.isFinite(area) ? area : null });
    }
  }
  cache.delete(layer.id);
  cache.set(layer.id, { stamp, refs });
  if (cache.size > 200) cache.delete(cache.keys().next().value!);
  return refs;
}

export async function mapItems(a: policy.Actor, id: string) {
  policy.assertCan(await policy.canUseCommunityMapData(a, id), "Access denied");
  const [company] = a.companyId ? await db.select().from(companies).where(eq(companies.id, a.companyId)) : [];
  const can = await policy.mapCapabilities(a, id, company);
  return db.transaction(
    async (tx) => {
      const [community] = await tx
        .select({
          id: communities.id,
          name: communities.name,
          city: communities.city,
          address: communities.address,
        })
        .from(communities)
        .where(eq(communities.id, id));
      if (!community) return null;
      const rows = await tx.select().from(mapLayers).where(eq(mapLayers.communityId, id)).orderBy(mapLayers.id);
      const shapes = new Map(rows.map((l) => [l.id, references(l)]));
      const layers = rows.map(
        ({
          id,
          layerKey,
          subLayerKey,
          displayName,
          color,
          strokeColor,
          strokeWeight,
          fillOpacity,
          isEnabled,
          version,
          updatedAt,
        }) => ({
          id,
          layerKey,
          subLayerKey,
          displayName,
          color,
          strokeColor,
          strokeWeight,
          fillOpacity,
          isEnabled,
          version,
          updatedAt,
        }),
      );
      const details = await tx
        .select({ id: assets.id, key: assetProperties.key, value: assetProperties.value })
        .from(assetProperties)
        .innerJoin(assets, eq(assets.id, assetProperties.assetId))
        .where(and(eq(assets.communityId, id), eq(assets.isArchived, false)))
        .orderBy(assetProperties.key);
      const grouped = new Map<string, Record<string, string>>();
      for (const r of details) {
        if (!grouped.has(r.id)) grouped.set(r.id, Object.create(null));
        grouped.get(r.id)![r.key] = r.value;
      }
      const items = [];
      for (const { archived, layerId, ref, required, ...item } of (await namedAssets(tx, id)).values()) {
        if (archived) continue;
        const props = grouped.get(item.id) ?? {};
        const match = layerId && ref ? shapes.get(layerId)?.get(ref) : null;
        const stored = props.sqFt?.trim() ? Number(props.sqFt) : NaN;
        items.push({
          ...item,
          props,
          feature: match ? { layerId, index: match.index } : null,
          sqFt: match?.area ?? (Number.isFinite(stored) ? stored : null),
          missing: policy.seesMissingDetails(a)
            ? missingRequiredKeys(required ?? [], new Set(Object.keys(props)))
            : [],
        });
      }
      const openSuggestions = can.review
        ? (
            await tx
              .select({ n: count() })
              .from(mapSuggestions)
              .where(and(eq(mapSuggestions.communityId, id), eq(mapSuggestions.status, "open")))
          )[0].n
        : null;
      // Names and colors for every kind of thing, so a new kind needs no change to the map itself.
      const types = await tx
        .select({
          key: assetTypes.key,
          label: assetTypes.label,
          layerKey: assetTypes.layerKey,
          subLayerKey: assetTypes.subLayerKey,
          color: assetTypes.color,
        })
        .from(assetTypes)
        .orderBy(assetTypes.sortOrder, assetTypes.key);
      return { community, layers, items, types, can, openSuggestions };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
