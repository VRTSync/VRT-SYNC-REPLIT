import { inventory, type Data, type Inventory } from "../map/data";
import { COMMUNITY_GROUPS, layerName, mapGroup } from "../map/kinds";
import { treeGroups, treeKind } from "../map/trees";
/** What is mapped on the property, counted and measured. The same items and the same names as the Map. */
export type Count = { name: string; count: number; sqFt: number; color?: string };
export type Group = { key: "community" | "irrigation" | "trees" | "snow"; label: string; view: string; rows: Count[] };
export function counted(raw: Inventory) {
  const data = inventory(raw),
    items = data.items.filter((i) => i.layerKey !== "outline");
  const group = (key: Group["key"], label: string): Group => {
    const rows = new Map<string, Count>();
    for (const i of items) {
      if (mapGroup(i) !== key || (i.subLayerKey === "tree") !== (key === "trees")) continue;
      const row = rows.get(i.subLayerKey) ?? { name: layerName(i.subLayerKey), count: 0, sqFt: 0 };
      row.count++;
      row.sqFt += i.sqFt ?? 0;
      rows.set(i.subLayerKey, row);
    }
    return { key, label, view: label, rows: [...rows.values()].sort((a, b) => b.sqFt - a.sqFt || b.count - a.count) };
  };
  const trees = group("trees", "Trees");
  const total = trees.rows.reduce((n, r) => n + r.count, 0);
  trees.rows = treeGroups(items, "Kind").rows.map((r) => ({ name: r.key, count: r.list.length, sqFt: 0, color: r.color }));
  return { data, trees: total, groups: [group("community", "Community"), group("irrigation", "Irrigation"), trees, group("snow", "Snow")].filter((g) => g.rows.length) };
}
const cell = (v: string | number | null) => {
  let s = String(v ?? "");
  if (typeof v === "string" && /^\s*[=+\-@]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};
export const csv = (rows: (string | number | null)[][]) => "\uFEFF" + rows.map((r) => r.map(cell).join(",") + "\r\n").join("");
/** Every mapped item on its own line. */
export function everything(data: Data) {
  const names = Object.fromEntries([["irrigation", "Irrigation"], ["trees", "Trees"], ["snow", "Snow"], ...COMMUNITY_GROUPS.map((g) => [g.key, "Community"])]);
  return csv([
    ["Group", "Type", "Name", "Kind of tree", "Condition", "Square feet"],
    ...data.items.filter((i) => i.layerKey !== "outline").map((i) => [
      i.subLayerKey === "tree" ? "Trees" : names[mapGroup(i)] ?? "Community",
      layerName(i.subLayerKey),
      i.name,
      i.subLayerKey === "tree" ? treeKind(i.props.species, i.named === false ? "" : i.name) : "",
      i.props.condition ?? "",
      i.sqFt ? Math.round(i.sqFt) : null,
    ]),
  ]);
}
