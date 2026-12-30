import { getDefaultLayerColor, groupOf, LAYER_GROUPS } from "@workspace/layer-colors";
import { motion as m } from "./motion";
export const groups: Record<string, string> = Object.fromEntries(LAYER_GROUPS.map((g) => [g.key, g.label]));
/** The group anything on the map belongs to: a layer, an item or a type. */
export const group = (i: { layerKey: string; subLayerKey: string }) => groupOf(i.layerKey, i.subLayerKey);
/** The map has four names for everyone: Community, Irrigation, Trees and Snow. Work orders keep all eight categories. */
const OWN_VIEW = ["irrigation", "trees", "snow"];
export const mapGroup = (i: { layerKey: string; subLayerKey: string }) => {
  const { key } = group(i);
  return OWN_VIEW.includes(key) ? key : "community";
};
export const inCommunity = (i: { layerKey: string; subLayerKey: string }) =>
  i.layerKey !== "outline" && i.subLayerKey !== "tree" && mapGroup(i) === "community";
/** The headings inside Community. */
export const COMMUNITY_GROUPS = LAYER_GROUPS.filter((g) => !OWN_VIEW.includes(g.key)).map((g) => ({
  key: g.key,
  label: g.label,
  holds: (i: { layerKey: string; subLayerKey: string }) => group(i).key === g.key,
}));
/** Which layers a view turns on. Overview uses the property's defaults instead. */
export const viewHolds = (view: string, l: { layerKey: string; subLayerKey: string }) =>
  view === "Work"
    ? ["bluegrass_area", "tree"].includes(l.subLayerKey)
    : view === "Trees"
      ? l.layerKey === "trees" || l.subLayerKey === "tree"
      : view === "Community"
        ? inCommunity(l)
        : l.layerKey === view.toLowerCase();
/** What a whole layer is called. Never the name of the file it came from. */
const plural: Record<string, string> = {
  bluegrass_area: "Lawn",
  native_area: "Native grass",
  landscape_bed: "Beds",
  pet_station: "Pet stations",
  annual_bed: "Annual beds / planters",
  building: "Buildings and units",
  garage: "Garages and carports",
  sidewalk: "Sidewalks",
  curb: "Curbs",
  court: "Courts",
  dumpster: "Dumpsters",
  mailbox: "Mailboxes",
  light: "Lights",
  sign: "Signs",
  tree: "Trees",
  controller: "Controllers",
  zone: "Zones",
  backflow: "Backflows",
  master_valve: "Master valves",
  flow_meter: "Flow meters",
  pump: "Pumps",
  quick_connect: "Quick connects",
  isolation_valve: "Isolation valves",
  qc_iso_valve: "QC isolation valves",
  wire_splice: "Wire splices",
  plow: "Plow",
  atv: "ATV",
  hand_shovel: "Hand shovel",
  ice_melt: "Ice melt",
  slicer: "Slicer",
  storage_area: "Snow storage",
  snow_area: "Snow areas",
};
export type Kind = {
  key: string;
  label: string;
  layerKey: string;
  subLayerKey: string;
  color: string | null;
};
const known = new Map<string, Kind>();
/** Types come with the property's map, so one added by staff has its own name and color right away. */
export function learn(types: Kind[] = []) {
  for (const t of types) known.set(t.key, t).set(t.subLayerKey, t);
}
export const layerName = (k: string) => plural[k] || known.get(k)?.label || label(k);
const names: Record<string, string> = {
  bluegrass_area: "Lawn",
  native_area: "Native grass",
  landscape_bed: "Landscape bed",
  pet_station: "Pet station",
  hand_shovel: "Hand shovel",
  qc_iso_valve: "QC isolation valve",
  annual_bed: "Annual bed / planter",
  building: "Building",
  garage: "Garage or carport",
  asphalt: "Asphalt",
  sidewalk: "Sidewalk",
  curb: "Curb",
  court: "Court",
  dumpster: "Dumpster",
  mailbox: "Mailboxes",
  light: "Light",
  sign: "Sign",
};
export const label = (k: string) =>
  names[k] || known.get(k)?.label || k.charAt(0).toUpperCase() + k.slice(1).replaceAll("_", " ");
export const color = (k: string, c?: string | null) => c || known.get(k)?.color || getDefaultLayerColor(k, 0);
export function badge(k: string, text: string, c: string) {
  return k === "controller" ? icon2(text, c) : icon(text, c);
}
function icon(t: string, c: string) {
  const k = document.createElement("canvas");
  k.width = k.height = m.badge;
  const g = k.getContext("2d")!;
  g.shadowColor = "rgba(0,0,0,.5)";
  g.shadowBlur = 7;
  g.shadowOffsetY = 2;
  g.beginPath();
  g.arc(32, 31, m.disk / 2, 0, 7);
  g.fillStyle = "#fff";
  g.fill();
  g.shadowColor = "transparent";
  g.beginPath();
  g.arc(32, 31, 17.5, 0, 7);
  g.fillStyle = c;
  g.fill();
  g.fillStyle = "#fff";
  g.font = "800 20px Inter,sans-serif";
  g.textAlign = "center";
  g.fillText(t, 32, 38);
  return g.getImageData(0, 0, 64, 64);
}
function icon2(t: string, c: string) {
  const k = document.createElement("canvas");
  k.width = k.height = m.badge;
  const g = k.getContext("2d")!;
  g.shadowColor = "rgba(0,0,0,.6)";
  g.shadowBlur = 8;
  g.fillStyle = "#fff";
  g.beginPath();
  g.roundRect(9, 9, 46, 46, 14);
  g.fill();
  g.shadowColor = "transparent";
  g.fillStyle = c;
  g.beginPath();
  g.roundRect(13, 13, 38, 38, 10);
  g.fill();
  g.fillStyle = "#fff";
  g.font = "800 26px Inter,sans-serif";
  g.textAlign = "center";
  g.fillText(t, 32, 41);
  return g.getImageData(0, 0, 64, 64);
}
