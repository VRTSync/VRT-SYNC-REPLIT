import { Fragment, useState, type CSSProperties } from "react";
import { LAYER_GROUPS } from "@workspace/layer-colors";
import { COMMUNITY_GROUPS, color, layerName, mapGroup } from "../kinds";
import type { Data, Layer, Scene } from "../data";
import { Icon } from "../../shell/icons";
import { CategoryIcon } from "../../synchub/CategoryTile";
import { MapIcon } from "../icons";
import { LayerTypes } from "./LayerTypes";
/** The same names as the buttons on the map, in the same order. */
const GROUPS = ["community", "irrigation", "trees", "snow"].map((key) => ({
  ...LAYER_GROUPS.find((g) => g.key === key)!,
  ...(key === "community" ? { label: "Community" } : {}),
}));
const heading = (l: Layer) => COMMUNITY_GROUPS.findIndex((g) => g.holds(l));
export function Layers({
  data,
  scene,
  failed,
  retry,
  on,
  toggle,
  save,
  pins,
  work,
  noSpot,
  border,
  simple,
  reduced,
  change,
}: {
  data: Data;
  scene: Scene;
  failed: Set<string>;
  retry: () => void;
  on: Set<string>;
  toggle: (ids: string[], v: boolean) => void;
  save: (l: Layer, c: string) => Promise<string | undefined>;
  pins: boolean;
  work: number;
  noSpot: number;
  border: boolean;
  simple: boolean;
  reduced: boolean;
  change: (key: string, v: boolean) => void;
}) {
  const [msg, set] = useState(""),
    [busy, wait] = useState(false),
    [managing, manage] = useState(false);
  const order = (l: Layer) => data.types?.findIndex((t) => t.subLayerKey === l.subLayerKey) ?? 0;
  return (
    <>
      {GROUPS.map(({ key, label: name, category, color: tone }) => {
        const layers = data.layers
          .filter(
            (l) =>
              l.layerKey !== "outline" &&
              mapGroup(l) === key &&
              (scene.counts.has(l.id) ||
                failed.has(l.id) ||
                data.items.some((i) => data.ids.get(i.id) === l.id)),
          )
          .sort((a, b) => heading(a) - heading(b) || order(a) - order(b));
        if (!layers.length) return null;
        const ids = layers.map((l) => l.id);
        const n = (l: Layer) =>
          scene.counts.get(l.id) ?? data.items.filter((i) => data.ids.get(i.id) === l.id).length;
        return (
          <div
            className={"mg" + (ids.some((id) => on.has(id)) ? " on" : "")}
            style={{ "--lc": tone } as CSSProperties}
            key={key}
          >
            <input
              className="msw"
              type="checkbox"
              role="switch"
              aria-label={name}
              data-testid={"group-" + key}
              checked={ids.every((id) => on.has(id))}
              onChange={(e) => toggle(ids, e.target.checked)}
            />
            <details>
              <summary data-testid={"expand-" + key}>
                <i>
                  <CategoryIcon category={category} />
                </i>
                <span>
                  <b>{name}</b>
                  <small>{layers.reduce((s, l) => s + n(l), 0).toLocaleString("en-US")} items</small>
                </span>
                <Icon name="caret" size={14} />
              </summary>
              {layers.map((l, n0) => (
                <Fragment key={l.id}>
                  {key === "community" &&
                    heading(layers[layers.length - 1]) !== heading(layers[0]) &&
                    (!n0 || heading(layers[n0 - 1]) !== heading(l)) && (
                      <h5 className="mt-h">{COMMUNITY_GROUPS[heading(l)]?.label}</h5>
                    )}
                  <div className="mt1">
                    <label>
                      <input
                        data-testid={"layer-" + l.id}
                        type="checkbox"
                        checked={on.has(l.id)}
                        onChange={(e) => toggle([l.id], e.target.checked)}
                      />
                      <span>
                        {layerName(l.subLayerKey)}
                        {!l.isEnabled && <small>Hidden from customers</small>}
                      </span>
                    </label>
                    <small>{n(l).toLocaleString("en-US")}</small>
                    {data.can.edit && !l.id.startsWith("local:") ? (
                      <input
                        key={String(l.version)}
                        type="color"
                        disabled={busy}
                        aria-label={"Color for " + layerName(l.subLayerKey)}
                        data-testid={"color-" + l.id}
                        defaultValue={color(l.subLayerKey, l.color)}
                        ref={(input) => {
                          if (!input) return;
                          // Native change commits the chosen color. Input also fires on every preview.
                          const commit = async () => {
                            const c = input.value;
                            if (busy || c === color(l.subLayerKey, l.color).toLowerCase()) return;
                            wait(true);
                            try {
                              const error = await save(l, c);
                              set(error || "");
                              if (error) input.value = color(l.subLayerKey, l.color);
                            } finally {
                              wait(false);
                            }
                          };
                          input.addEventListener("change", commit);
                          return () => input.removeEventListener("change", commit);
                        }}
                      />
                    ) : (
                      <i style={{ background: color(l.subLayerKey, l.color) }} />
                    )}
                  </div>
                </Fragment>
              ))}
            </details>
            {ids.some((id) => failed.has(id)) && (
              <button className="mbtn" data-testid={"retry-" + key} onClick={retry}>
                Couldn't load. Try again
              </button>
            )}
          </div>
        );
      })}
      <h4 className="mfh">Also on the map</h4>
      {[
        [
          "pins",
          "Work orders",
          pins,
          `${work - noSpot} on the map${noSpot ? `, ${noSpot} with no spot marked` : ""}`,
        ],
        ["border", "Property line", border],
        ["animations", "Animations", !simple],
      ].map(([key, name, v, note]) =>
        key === "border" && !scene.border.lines.length ? null : (
          <label className={"mg mg1" + (v ? " on" : "")} key={String(key)}>
            <i>
              {key === "pins" ? (
                <Icon name="hub" size={18} />
              ) : (
                <MapIcon name={key === "border" ? "expand" : "play"} size={16} />
              )}
            </i>
            <span>
              <b>{name}</b>
              {note && <small>{note}</small>}
            </span>
            <input
              className="msw"
              data-testid={"toggle-" + key}
              type="checkbox"
              role="switch"
              disabled={key === "animations" && reduced}
              checked={!!v}
              onChange={(e) => change(String(key), e.target.checked)}
            />
          </label>
        ),
      )}
      {data.can.edit && (
        <button className="mbtn mlt" data-testid="layer-types" onClick={() => manage(true)}>
          <MapIcon name="edit" size={15} /> Layer types
        </button>
      )}
      {managing && <LayerTypes close={() => manage(false)} />}
      <p role="alert">{msg}</p>
    </>
  );
}
