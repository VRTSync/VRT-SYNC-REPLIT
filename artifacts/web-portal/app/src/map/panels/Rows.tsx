import { CategoryIcon } from "../../synchub/CategoryTile";
import { color, label } from "../kinds";
import type { Data, Item, Scene, Work } from "../data";
export const itemCategory = (i: Item) =>
  i.layerKey === "trees" ? "tree" : i.layerKey === "community" ? "landscape" : i.layerKey;
export function itemColor(i: Item, data: Data, scene: Scene) {
  const clock = scene.clocks.get(i.id);
  return (
    (clock && scene.irrigation.colors.get(clock)) ||
    color(i.subLayerKey, data.layers.find((l) => l.id === data.ids.get(i.id))?.color)
  );
}
export function WorkRow({
  work: w,
  pick,
  ...rest
}: {
  work: Work;
  pick: () => void;
  id?: string;
  "data-testid"?: string;
  "aria-pressed"?: boolean;
}) {
  return (
    <button className="mf" onClick={pick} data-testid={"row-item-" + w.number} {...rest}>
      <i className={"mtile cat-" + w.category}>
        <CategoryIcon category={w.category} />
      </i>
      <span>
        <b>{w.title}</b>
        <small>
          #{w.number} · {w.status.label}
          {w.safety && (
            <>
              {" · "}
              <em>Safety</em>
            </>
          )}
        </small>
      </span>
    </button>
  );
}
export function ItemRow({
  item: i,
  tint,
  pick,
  ...rest
}: {
  item: Item;
  tint: string;
  pick: () => void;
  id?: string;
  "data-testid"?: string;
  "aria-pressed"?: boolean;
}) {
  return (
    <button className="mf" onClick={pick} {...rest}>
      <i style={{ background: tint }}>
        <CategoryIcon category={itemCategory(i)} />
      </i>
      <span>
        <b>{i.name}</b>
        <small>
          {label(i.type)}
          {i.sqFt ? " · " + Math.round(i.sqFt).toLocaleString("en-US") + " sq ft" : ""}
        </small>
      </span>
    </button>
  );
}
