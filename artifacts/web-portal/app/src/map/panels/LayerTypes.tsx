import { useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { groupOf, LAYER_GROUPS } from "@workspace/layer-colors";
import { api, errorMessage } from "../../api";
import { useFocusTrap } from "../../schedule/useFocusTrap";
import { CategoryIcon } from "../../synchub/CategoryTile";
import { color, layerName, learn, type Kind } from "../kinds";
import { MapIcon } from "../icons";

type AssetType = Kind & { isActive: boolean; sortOrder: number };
const shapes: Record<string, [string, string[]]> = {
  area: ["Area", ["polygon", "point"]],
  point: ["Point", ["point"]],
  line: ["Line", ["line", "polygon"]],
};
/** "EV charger" becomes ev_charger. */
export const typeKey = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^[^a-z]+|_+$/g, "")
    .slice(0, 40);

/** VRTSync Staff only. The list is shared by every property. */
export function LayerTypes({ close }: { close: () => void }) {
  const cache = useQueryClient();
  const panel = useRef<HTMLDivElement>(null);
  const trap = useFocusTrap(panel, close);
  const q = useQuery({
    queryKey: ["asset-types"],
    queryFn: ({ signal }) => api<AssetType[]>("/api/asset-types", { signal }),
    retry: false,
  });
  const [name, setName] = useState(""),
    [group, setGroup] = useState("site"),
    [shape, setShape] = useState("point"),
    [tint, setTint] = useState("#16a34a"),
    [message, say] = useState(""),
    [failed, fail] = useState(""),
    [busy, wait] = useState(false);
  async function add() {
    if (busy) return;
    say("");
    const key = typeKey(name);
    if (key.length < 2) {
      fail("Give it a name first.");
      return;
    }
    if (
      q.data?.some(
        (t) =>
          t.key === key ||
          t.subLayerKey === key ||
          layerName(t.subLayerKey).toLowerCase() === name.trim().toLowerCase(),
      )
    ) {
      fail(`${name.trim()} is already in the list.`);
      return;
    }
    fail("");
    wait(true);
    try {
      const added = await api<AssetType>("/api/asset-types", {
        method: "POST",
        body: {
          key,
          label: name.trim(),
          layerKey: group,
          subLayerKey: key,
          allowedGeometry: shapes[shape][1],
          optionalKeys: ["name"],
          sortOrder: 50,
          color: tint,
        },
      });
      learn([added]);
      setName("");
      say(`${added.label} is ready to add on any property.`);
      await Promise.all([
        cache.invalidateQueries({ queryKey: ["asset-types"] }),
        cache.invalidateQueries({ queryKey: ["map-items"] }),
      ]);
    } catch (e) {
      fail(errorMessage(e));
    } finally {
      wait(false);
    }
  }
  return createPortal(
    <div className="vrt-synchub aw-bg">
      <div
        className="aw lt"
        role="dialog"
        aria-modal="true"
        aria-label="Layer types"
        data-testid="layer-types-window"
        ref={panel}
        tabIndex={-1}
        onKeyDown={trap}
      >
        <header>
          <div>
            <small>VRTSync Staff</small>
            <h2>Layer types</h2>
          </div>
          <button aria-label="Close" data-testid="layer-types-close" onClick={close}>
            <MapIcon name="close" size={17} />
          </button>
        </header>
        <div className="aw-body">
          <p>The same for every property. A type shows on a property's map once something is added there.</p>
          {q.isPending && <p role="status">Loading…</p>}
          {q.isError && (
            <button className="linkbtn" data-testid="retry-types" onClick={() => void q.refetch()}>
              Couldn't load the list. Try again
            </button>
          )}
          {q.data &&
            LAYER_GROUPS.map((g) => (
              <div className="lt-g" key={g.key} style={{ "--lc": g.color } as CSSProperties}>
                <h3>
                  <CategoryIcon category={g.category} />
                  {g.label}
                </h3>
                <div>
                  {q.data
                    .filter((t) => groupOf(t.layerKey, t.subLayerKey).key === g.key)
                    .sort((a, b) => a.sortOrder - b.sortOrder)
                    .map((t) => (
                      <span key={t.key}>
                        <i style={{ background: t.color || color(t.subLayerKey) }} />
                        {layerName(t.subLayerKey)}
                      </span>
                    ))}
                </div>
              </div>
            ))}
          <div className="lt-add">
            <h3>Add a type</h3>
            <div>
              <label>
                Name
                <input
                  data-testid="type-name"
                  maxLength={60}
                  placeholder="EV charger"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label>
                Group
                <select data-testid="type-group" value={group} onChange={(e) => setGroup(e.target.value)}>
                  {LAYER_GROUPS.map((g) => (
                    <option key={g.key} value={g.key}>
                      {g.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Drawn as
                <select data-testid="type-shape" value={shape} onChange={(e) => setShape(e.target.value)}>
                  {Object.entries(shapes).map(([k, [label]]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Color
                <input
                  data-testid="type-color"
                  type="color"
                  value={tint}
                  onChange={(e) => setTint(e.target.value)}
                />
              </label>
              <button className="btn btn-primary" data-testid="type-add" disabled={busy} onClick={add}>
                Add type
              </button>
            </div>
            {failed && (
              <p className="bad" role="alert">
                {failed}
              </p>
            )}
            <p role="status">{message}</p>
          </div>
        </div>
      </div>
    </div>,
    document.querySelector(".vrt-app") ?? document.body,
  );
}
