import { CONTROLLER_PALETTE } from "@workspace/layer-colors";
import type { Item } from "./data";
export function controllerColors(items: Item[]) {
  const result = new Map<string, string>(),
    used = new Set<string>();
  for (const i of items) {
    let c = i.props.controllerColor?.trim().toLowerCase();
    if (/^#[0-9a-f]{3}$/.test(c)) c = c.replace(/[0-9a-f]/g, "$&$&");
    if (/^#[0-9a-f]{6}$/.test(c) && c !== "#999999" && !used.has(c)) {
      result.set(i.id, c);
      used.add(c);
    }
  }
  let next = 0;
  for (const i of items)
    if (!result.has(i.id)) {
      const c =
        CONTROLLER_PALETTE.find((c) => !used.has(c.toLowerCase())) ||
        CONTROLLER_PALETTE[next++ % CONTROLLER_PALETTE.length];
      used.add(c.toLowerCase());
      result.set(i.id, c);
    }
  return result;
}
export function water(items: Item[], refs: Map<string, Item>) {
  const controllers = items.filter((i) => i.subLayerKey === "controller");
  const colors = controllerColors(controllers);
  const clocks = new Map(controllers.map((i) => [i.id, i.id]));
  const boxes = new Map<string, Item[]>();
  const boxByZone = new Map<string, Item[]>();
  const zones = items
    .filter((i) => i.subLayerKey === "zone")
    .sort((a, b) =>
      (a.props.zoneNumber || "~").localeCompare(b.props.zoneNumber || "~", "en", { numeric: true }),
    );
  for (const z of zones) {
    const ref = z.props.controllerFeatureRef?.trim();
    const id = ref && refs.get(ref)?.id;
    if (id) clocks.set(z.id, id);
    if (z.props.valveBoxRef) {
      const key = JSON.stringify([id || ref || "", z.props.valveBoxRef]);
      if (!boxes.has(key)) boxes.set(key, []);
      const group = boxes.get(key)!;
      group.push(z);
      boxByZone.set(z.id, group);
    }
  }
  const children = (id?: string) => zones.filter((z) => clocks.get(z.id) === id);
  return { clocks, colors, boxByZone, controllers, children };
}
