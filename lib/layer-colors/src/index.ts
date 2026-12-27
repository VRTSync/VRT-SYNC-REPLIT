import { CONTROLLER_COLORS } from "@workspace/leaflet-template";

/**
 * The eight map layer groups, in the order every screen lists them. Work orders and contracts use the same
 * eight as their categories. A new kind of thing on the map is a row in asset_types, not a change here.
 */
export const LAYER_GROUPS = [
  { key: "community", label: "Landscape", category: "landscape", color: "#2E8B57" },
  { key: "trees", label: "Trees", category: "tree", color: "#5f8a35" },
  { key: "irrigation", label: "Irrigation", category: "irrigation", color: "#1767c2" },
  { key: "snow", label: "Snow", category: "snow", color: "#44536a" },
  { key: "buildings", label: "Buildings", category: "buildings", color: "#b45309" },
  { key: "pavement", label: "Pavement", category: "pavement", color: "#475569" },
  { key: "amenities", label: "Amenities", category: "amenities", color: "#0891b2" },
  { key: "site", label: "Site items", category: "site", color: "#be185d" },
] as const;
export type LayerGroupKey = (typeof LAYER_GROUPS)[number]["key"];
export type WorkCategory = (typeof LAYER_GROUPS)[number]["category"];
export const LAYER_GROUP_KEYS = LAYER_GROUPS.map((g) => g.key) as [LayerGroupKey, ...LayerGroupKey[]];
export const WORK_CATEGORIES = LAYER_GROUPS.map((g) => g.category) as [WorkCategory, ...WorkCategory[]];
export const CATEGORY_LABELS = Object.fromEntries(LAYER_GROUPS.map((g) => [g.category, g.label])) as Record<
  WorkCategory,
  string
>;
/**
 * The group a layer is shown in. Pet stations are stored under "community" because the phone app still
 * looks for them there, but everyone sees them with the other site items.
 */
export function groupOf(layerKey: string, subLayerKey?: string) {
  const key = subLayerKey === "pet_station" ? "site" : layerKey;
  return LAYER_GROUPS.find((g) => g.key === key) ?? LAYER_GROUPS[LAYER_GROUPS.length - 1];
}

export const SUBLAYER_DEFAULT_COLORS: Record<string, string> = {
  bluegrass_area: '#2E8B57',
  native_area: '#8F9779',
  landscape_bed: '#8B5A2B',
  pet_station: '#1ABC9C',
  backflow: '#00BFFF',
  master_valve: '#1F4E79',
  flow_meter: '#00CED1',
  qc_iso_valve: '#87CEEB',
  isolation_valve: '#F39C12',
  quick_connect: '#E67E22',
  wire_splice: '#9B59B6',
  plow: '#64748b',
  atv: '#6A5ACD',
  hand_shovel: '#E83E8C',
  ice_melt: '#FF8C00',
  slicer: '#D62828',
  storage_area: '#708090',
  tree: '#7c9a3f',
  annual_bed: '#d946ef',
  building: '#f59e0b',
  garage: '#c08457',
  asphalt: '#94a3b8',
  sidewalk: '#e2d9c8',
  curb: '#a8a29e',
  pool: '#22d3ee',
  clubhouse: '#a78bfa',
  playground: '#fb923c',
  court: '#84cc16',
  dumpster: '#dc2626',
  mailbox: '#4f46e5',
  light: '#facc15',
  sign: '#0ea5e9',
};

export { CONTROLLER_COLORS };
export const CONTROLLER_PALETTE: string[] = CONTROLLER_COLORS;

export function getDefaultLayerColor(subLayerKey: string, existingCount: number): string {
  if (subLayerKey in SUBLAYER_DEFAULT_COLORS) {
    return SUBLAYER_DEFAULT_COLORS[subLayerKey];
  }
  return CONTROLLER_COLORS[existingCount % CONTROLLER_COLORS.length];
}
