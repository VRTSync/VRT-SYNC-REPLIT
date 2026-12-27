import type { CSSProperties } from "react";
import type { Item, Scene } from "../data";
import { MapIcon } from "../icons";
import { label } from "../kinds";
export function Zones({
  zones,
  pick,
  active,
  tint = "#0C1D31",
}: {
  zones: Item[];
  active?: string;
  tint?: string;
  pick: (i: Item) => void;
}) {
  return (
    <div className="mzr" style={{ "--c": tint } as CSSProperties}>
      {zones.map((z) => (
        <button
          key={z.id}
          aria-pressed={active === z.id}
          data-testid={"zone-" + z.id}
          onClick={() => pick(z)}
        >
          {z.props.zoneNumber || "?"}
        </button>
      ))}
    </div>
  );
}
function breakdown(list: Item[]) {
  const types = new Map<string, number>();
  for (const z of list) {
    const t = z.props.zoneType
      ?.trim()
      .toLowerCase()
      .replace(/[_-]/g, " ")
      .replace(/\?+/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^popups?$/, "pop up")
      .replace(/^(pop up|rotor)s$/, "$1");
    if (t && t !== "not recorded") types.set(t, (types.get(t) || 0) + 1);
  }
  const details = [...types]
    .sort((a, b) => b[1] - a[1])
    .map(([t, n]) => `${n} ${t}${n > 1 && ["rotor", "pop up"].includes(t) ? "s" : ""}`)
    .join(", ");
  return list.length
    ? `${list.length} zone${list.length === 1 ? "" : "s"}${details ? ": " + details : ""}`
    : "";
}
export function Water({
  items,
  model,
  pick,
  active,
  step,
  play,
  playing,
}: {
  items: Item[];
  model: Scene["irrigation"];
  pick: (i: Item) => void;
  active?: string;
  step?: Item;
  play: (items: Item[]) => void;
  playing: boolean;
}) {
  const { controllers, children, colors } = model;
  const single = controllers.length === 1;
  const steps = single ? children(controllers[0].id) : controllers;
  const other = new Map<string, number>();
  for (const i of items)
    if (i.layerKey === "irrigation" && !["controller", "zone"].includes(i.subLayerKey))
      other.set(i.subLayerKey, (other.get(i.subLayerKey) || 0) + 1);
  return (
    <>
      {!!controllers.length && (
        <p className="mp">Each zone has its controller's color. Pick a controller to see its zones.</p>
      )}
      {controllers.map((c) => {
        const zones = children(c.id);
        return (
          <div key={c.id}>
            <button
              className="mct"
              style={{ "--c": colors.get(c.id) } as CSSProperties}
              data-testid={"clock-" + c.id}
              aria-pressed={active === c.id}
              onClick={() => pick(c)}
            >
              <i>{c.props.controllerKey || c.name[0]}</i>
              <span>
                <b>{c.name}</b>
                <small>{breakdown(zones)}</small>
              </span>
            </button>
            {active === c.id && <Zones zones={zones} active={step?.id} tint={colors.get(c.id)} pick={pick} />}
          </div>
        );
      })}
      {!!steps.length && (
        <button className="mv-action" data-testid="play-water" onClick={() => play(steps)}>
          <MapIcon name={playing ? "pause" : "play"} size={15} />
          {playing ? "Stop" : single ? "Step through the zones" : "Step through the controllers"}
        </button>
      )}
      {single && step && <p>Zone {step.props.zoneNumber || "?"}</p>}
      {!!children().length && (
        <>
          <h4 className="mfh">No controller on file</h4>
          <Zones zones={children()} pick={pick} />
        </>
      )}
      {[...other].map(([t, n]) => (
        <p key={t}>
          {label(t)}: {n}
        </p>
      ))}
    </>
  );
}
