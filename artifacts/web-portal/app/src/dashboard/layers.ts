import { groupOf, LAYER_GROUPS } from "@workspace/layer-colors";
import { isStaff } from "../session";
import type { LayerGroup, PropertyScheduleCounts } from "./types";

export interface LayerDef {
  key: LayerGroup;
  label: string;
  color: string;
}

export const LAYER_DEFS: readonly LayerDef[] = LAYER_GROUPS;

export const LAYER_BY_KEY = Object.fromEntries(LAYER_DEFS.map((l) => [l.key, l])) as Record<LayerGroup, LayerDef>;

export type PinTone = "red" | "amber" | "teal" | "navy";

export const PIN_COLORS: Record<PinTone, string> = {
  red: "#ef4444",
  amber: "#f59e0b",
  teal: "#25C1AC",
  navy: "#0C1D31",
};

export function isLayerGroup(value: string | null | undefined): value is LayerGroup {
  return LAYER_DEFS.some((l) => l.key === value);
}

export function dashboardLayerKey(userId: string): string {
  return `vrtsync_dashboard_layer_${userId}`;
}

export function dashboardBaseKey(userId: string): string {
  return `vrtsync_dashboard_base_${userId}`;
}

export function getVisibleLayers(
  views: Record<LayerGroup, number> | null | undefined,
  enabledLayerKeys: Iterable<string> = [],
): { layers: LayerDef[]; allHidden: boolean } {
  const enabledSet = new Set(enabledLayerKeys);
  const layers = LAYER_DEFS.filter((def) => {
    const count = views?.[def.key] ?? 0;
    return count > 0 || enabledSet.has(def.key);
  });
  return { layers, allHidden: layers.length === 0 };
}

export function resolveStartingLayer(options: {
  visible: readonly LayerDef[];
  storedLayer: string | null | undefined;
  preference: LayerGroup | null | undefined;
}): LayerGroup | null {
  const { visible, storedLayer, preference } = options;
  if (visible.length === 0) return null;
  const visibleKeys = new Set(visible.map((l) => l.key));
  if (preference && visibleKeys.has(preference)) return preference;
  if (isLayerGroup(storedLayer) && visibleKeys.has(storedLayer)) return storedLayer;
  return visible[0].key;
}

export function pinTone(
  schedule: Pick<PropertyScheduleCounts, "overdue" | "pastWindow" | "open"> | null | undefined,
  role: string,
): PinTone {
  if (isStaff(role) || !schedule) return "navy";
  if (schedule.overdue > 0) return "red";
  if (schedule.pastWindow > 0) return "amber";
  if (schedule.open > 0) return "teal";
  return "navy";
}

/**
 * Returns the communityId to select before navigating when an item belongs
 * to a different property than the current activeId; otherwise null.
 */
export function openTarget(
  item: { communityId?: string | null },
  activeId: string | null,
): string | null {
  const cid = item.communityId ?? null;
  if (!cid || cid === activeId) return null;
  return cid;
}

const mapView: Partial<Record<LayerGroup, string>> = { community: "community", irrigation: "irrigation", trees: "trees", snow: "snow" };

export function fullMapHref(_role: string, communityId: string | null, layer?: LayerGroup | null): string {
  if (!communityId) return "/app/map";
  const query = new URLSearchParams({ community: communityId });
  if (layer) query.set("view", mapView[layer] ?? "overview");
  return `/app/map?${query}`;
}

export type WorkPin = {id:string;number:number;title:string;safety:boolean;latitude:number|null;longitude:number|null};
export function located(pin:WorkPin):pin is WorkPin & {latitude:number;longitude:number} {
  return pin.latitude!==null && pin.longitude!==null && Number.isFinite(pin.latitude) && Number.isFinite(pin.longitude) && Math.abs(pin.latitude)<=90 && Math.abs(pin.longitude)<=180;
}
export function selectedMapLayers<T extends {isEnabled:boolean;layerKey:string;subLayerKey?:string}>(layers:T[],selected:LayerGroup|null,multiple?:LayerGroup[]) {
  return layers.filter(l=> {
    if (!l.isEnabled || !isLayerGroup(l.layerKey)) return false;
    const { key } = groupOf(l.layerKey, l.subLayerKey);
    return multiple ? multiple.includes(key) : key===selected;
  });
}
