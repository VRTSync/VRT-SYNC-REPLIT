import { getDefaultLayerColor } from "@workspace/layer-colors";
import { motion as m } from "./motion";
export const groups: Record<string, string> = {
  community: "Community",
  irrigation: "Irrigation",
  trees: "Trees",
  snow: "Snow",
};
const names: Record<string, string> = {
  bluegrass_area: "Lawn",
  native_area: "Native area",
  landscape_bed: "Landscape bed",
  pet_station: "Pet station",
  hand_shovel: "Hand shovel",
  qc_iso_valve: "QC isolation valve",
};
export const label = (k: string) => names[k] || k.charAt(0).toUpperCase() + k.slice(1).replaceAll("_", " ");
export const color = (k: string, c?: string | null) => c || getDefaultLayerColor(k, 0);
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
