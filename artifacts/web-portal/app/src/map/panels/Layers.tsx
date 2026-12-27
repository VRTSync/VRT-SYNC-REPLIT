import { useState, type CSSProperties } from "react";
import { groups, color } from "../kinds";
import type { Data, Layer, Scene } from "../data";
import { Icon } from "../../shell/icons";
import { CategoryIcon } from "../../synchub/CategoryTile";
import { MapIcon } from "../icons";
const look: Record<string, [string, string]> = {
  community: ["landscape", "#2E8B57"],
  irrigation: ["irrigation", "#1767c2"],
  trees: ["tree", "#5f8a35"],
  snow: ["snow", "#44536a"],
};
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
    [busy, wait] = useState(false);
  return (
    <>
      {Object.entries(groups).map(([key, name]) => {
        const layers = data.layers.filter(
          (l) =>
            l.layerKey === key &&
            (scene.counts.has(l.id) ||
              failed.has(l.id) ||
              data.items.some((i) => data.ids.get(i.id) === l.id)),
        );
        if (!layers.length) return null;
        const ids = layers.map((l) => l.id);
        const n = (l: Layer) =>
          scene.counts.get(l.id) ?? data.items.filter((i) => data.ids.get(i.id) === l.id).length;
        return (
          <div
            className={"mg" + (ids.some((id) => on.has(id)) ? " on" : "")}
            style={{ "--lc": look[key]?.[1] || "#0C1D31" } as CSSProperties}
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
                  <CategoryIcon category={look[key]?.[0] || "landscape"} />
                </i>
                <span>
                  <b>{name}</b>
                  <small>{layers.reduce((s, l) => s + n(l), 0).toLocaleString("en-US")} items</small>
                </span>
                <Icon name="caret" size={14} />
              </summary>
              {layers.map((l) => (
                <div key={l.id} className="mt1">
                  <label>
                    <input
                      data-testid={"layer-" + l.id}
                      type="checkbox"
                      checked={on.has(l.id)}
                      onChange={(e) => toggle([l.id], e.target.checked)}
                    />
                    <span>
                      {l.displayName}
                      {!l.isEnabled && <small>Hidden from customers</small>}
                    </span>
                  </label>
                  <small>{n(l).toLocaleString("en-US")}</small>
                  {data.can.edit && !l.id.startsWith("local:") ? (
                    <input
                      key={String(l.version)}
                      type="color"
                      disabled={busy}
                      aria-label={"Color for " + l.displayName}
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
      {[
        [
          "pins",
          "Open work orders",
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
      <p role="alert">{msg}</p>
    </>
  );
}
