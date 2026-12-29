import { useQuery } from "@tanstack/react-query";
import type { Feature, FeatureCollection } from "geojson";
import { groupOf, LAYER_GROUPS } from "@workspace/layer-colors";
import { api } from "../api";
import { bounds, coords, features, inventory, join, spot, type Inventory, type Item, type XY } from "../map/data";
import { distance } from "../map/geometry";

/** Where some work happened. Neither one chosen means VRTSync staff will place it. */
export interface Place {
  items: string[];
  whole: boolean;
}
export const NOWHERE: Place = { items: [], whole: false };
export const placed = (p: Place) => p.whole || p.items.length > 0;

const groupFor = (category: string): string | undefined => LAYER_GROUPS.find((g) => (g.category as string) === category)?.key;

/** The map items this kind of work is done on, with a spot for each. */
export function usePlaces(communityId: string, category: string) {
  return useQuery({
    queryKey: ["places", communityId, category],
    enabled: !!communityId,
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      const data = inventory(await api<Inventory>(`/api/communities/${encodeURIComponent(communityId)}/map-items`, { signal }));
      const group = groupFor(category);
      const fits = (i: { layerKey: string; subLayerKey: string }) => !group || groupOf(i.layerKey, i.subLayerKey).key === group;
      const layers = data.layers.filter((l) => l.layerKey === "outline" || (group && fits(l)));
      const shapes = new Map<string, Feature[]>();
      await Promise.all(
        // Items added by hand have no map file. One layer that won't load must not hide the rest.
        layers.filter((l) => !l.id.startsWith("local:")).map(async (l) => {
          const shape = await api<Feature | FeatureCollection>(`/api/map-layers/${encodeURIComponent(l.id)}/geojson`, { signal }).catch(() => null);
          if (shape) shapes.set(l.id, features(shape));
        }),
      );
      const scene = join({ ...data, layers }, shapes);
      const at = (i: Item): XY | undefined => {
        const point = spot(i),
          shape = scene.geometry.get(i.id);
        return point ?? (shape && bounds(coords(shape)).center);
      };
      const items = data.items.filter((i) => i.layerKey !== "outline").flatMap((i) => {
        const point = at(i);
        return point ? [{ id: i.id, name: i.name, type: i.subLayerKey, fits: fits(i), point }] : [];
      });
      return { items, scene, byId: new Map(items.map((i) => [i.id, i])) };
    },
  });
}
export type Places = NonNullable<ReturnType<typeof usePlaces>["data"]>;
export type Spot = Places["items"][number];

export const near = (p: Places, pin: XY | null, count = 3) =>
  pin
    ? p.items.filter((i) => i.fits).map((i) => ({ ...i, feet: Math.round(distance(pin, i.point)) })).filter((i) => i.feet < 250).sort((a, b) => a.feet - b.feet).slice(0, count)
    : [];
/** Every word has to be there, and a number has to match whole: "zone 1" is not zone 11. */
export function find(p: Places, text: string) {
  const words = text.toLowerCase().split(/[\s,]+/).filter(Boolean);
  if (!words.length) return [];
  return p.items
    .filter((i) => {
      const parts = i.name.toLowerCase().split(/[\s,]+/);
      return words.every((w) => parts.some((x) => (/^\d+$/.test(w) ? x === w : x.startsWith(w))));
    })
    .sort((a, b) => Number(b.fits) - Number(a.fits) || a.name.localeCompare(b.name, undefined, { numeric: true }))
    .slice(0, 6);
}
