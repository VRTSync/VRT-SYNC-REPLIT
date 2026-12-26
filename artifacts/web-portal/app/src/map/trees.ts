import type { Item } from "./data";
import { motion as m } from "./motion";
const kinds = [
  "Ponderosa pine",
  "Spruce",
  "Crabapple",
  "Honeylocust",
  "Linden",
  "Black walnut",
  "Maple",
  "Elm",
  "Purple leaf plum",
  "Oak",
];
const patterns = [
  /ponderosa/,
  /spruce/,
  /crab/,
  /locust/,
  /linden|little leaf/,
  /walnu/,
  /maple/,
  /elm/,
  /purple|plum/,
  /oak/,
  /horse chestnut/,
  /mulberry/,
  /hawthorn/,
  /aspen/,
  /lilac/,
  /sumac/,
  /pear/,
  /apricot/,
  /apple/,
  /hack ?berry/,
  /\bash\b/,
  /pine/,
];
export const names = [
  ...kinds,
  "Horse chestnut",
  "Mulberry",
  "Hawthorn",
  "Aspen",
  "Lilac",
  "Sumac",
  "Pear",
  "Apricot",
  "Apple",
  "Hackberry",
  "Ash",
  "Pine",
];
const cap = (s: string) => s[0]?.toUpperCase() + s.slice(1);
export function treeKind(species?: string | null, name?: string | null) {
  const s = (species?.trim() || name || "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ")
    .replace(/\s*\d+$/, "");
  if (!s || s.startsWith("untitled")) return "Not recorded";
  return names[patterns.findIndex((r) => r.test(s))] || cap(s);
}
export function treeGroups(items: Item[], by: string) {
  const trees = items.filter((i) => i.subLayerKey === "tree");
  const choices = ["Kind"];
  if (trees.some((i) => i.props.condition?.trim())) choices.push("Condition");
  if (trees.some((i) => i.props.trunkIn?.trim() || i.props.heightFt?.trim())) choices.push("Size");
  const groups = new Map<string, Item[]>();
  for (const i of trees) {
    const p = i.props;
    const name =
      by === "Condition"
        ? cap(p.condition?.trim().toLowerCase() || "not recorded")
        : by === "Size"
          ? p.trunkIn?.trim()
            ? `${p.trunkIn} in trunk`
            : p.heightFt?.trim()
              ? `${p.heightFt} ft tall`
              : "Not recorded"
          : treeKind(p.species, i.named === false ? "" : i.name);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(i);
  }
  const sorted = [...groups].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  const palette = m.species.slice(0, 10);
  const colors = new Map<string, string>();
  for (const [key] of sorted.slice(0, 10))
    if (kinds.includes(key)) colors.set(key, m.species[kinds.indexOf(key)]);
  const rows = sorted.map(([key, list], n) => {
    const color =
      colors.get(key) ?? (n < 10 ? palette.find((c) => ![...colors.values()].includes(c))! : m.species[10]);
    colors.set(key, color);
    return { key, list, color };
  });
  return { choices, rows, worth: trees.filter((i) => /^(fair|poor)$/i.test(i.props.condition?.trim())) };
}
