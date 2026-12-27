import { useEffect, useState, type CSSProperties } from "react";
import { CategoryIcon } from "../../synchub/CategoryTile";
import { MapIcon } from "../icons";
import type { Item } from "../data";
import { label } from "../kinds";
import { api } from "../../api";
export const ordered = (items: Item[]) =>
  items
    .filter((i) => Number(i.props.clearOrder) > 0)
    .sort((a, b) => Number(a.props.clearOrder) - Number(b.props.clearOrder));
export function Snow({
  totals,
  items,
  staff,
  community,
  pick,
  reload,
  playing,
  play,
  step,
  canPlay,
}: {
  totals: ReturnType<typeof import("../data").snowTotals>;
  items: Item[];
  staff: boolean;
  community: string;
  pick: (i: Item) => void;
  reload: () => Promise<unknown>;
  playing: boolean;
  play: () => void;
  step: number;
  canPlay: boolean;
}) {
  const [editing, edit] = useState(false);
  const list = ordered(items),
    storage = items.filter((i) => i.subLayerKey === "storage_area");
  if (staff && editing) return <Editor {...{ list, items, community, reload }} close={() => edit(false)} />;
  return (
    <>
      <div className="mng">
        {[...totals]
          .sort(([a], [b]) => Number(b === "plow") - Number(a === "plow"))
          .map(([t, { count, area }]) => {
            const kind = t === "hand_shovel" ? "shovel" : t === "atv" ? "ATV" : label(t).toLowerCase();
            return (
              <div key={t} className="mnu">
                <i
                  style={
                    {
                      "--c": t === "plow" ? "#2563eb" : "#db2777",
                    } as CSSProperties
                  }
                >
                  {t === "plow" || t === "atv" ? (
                    <MapIcon name="truck" size={17} />
                  ) : (
                    <CategoryIcon category="snow" />
                  )}
                </i>
                <b>{area ? Math.round(area).toLocaleString("en-US") : count}</b>
                <small>
                  {area ? "sq ft " + (["plow", "shovel"].includes(kind) ? "to " : "") : ""}
                  {kind}
                </small>
              </div>
            );
          })}
      </div>
      {!!list.length && (
        <>
          <h4 className="mfh">Clearing order</h4>
          {list.map((i, n) => (
            <button
              key={i.id}
              data-testid={"step-" + i.id}
              className="mv-row"
              aria-current={step === n}
              onClick={() => pick(i)}
            >
              <strong>{step > n ? "✓" : n + 1}</strong>
              <span>
                <b>{i.name}</b>
                <small>{i.props.clearWhen}</small>
              </span>
            </button>
          ))}
          {canPlay ? (
            <button className="mv-action" data-testid="play-route" onClick={play}>
              <MapIcon name={playing ? "pause" : "play"} size={15} />
              {playing ? "Stop" : "Play the route"}
            </button>
          ) : (
            <p>Some steps have no mapped route or area.</p>
          )}
        </>
      )}
      {staff && !playing && (
        <>
          {!list.length && <p className="mhint">No clearing order yet</p>}
          {[...totals.values()].some((t) => t.unlinked > 0) && (
            <p className="mhint">
              Shapes without asset records need to be linked before they can be ordered.
            </p>
          )}
          <button
            className="mbtn"
            disabled={!items.length}
            data-testid="set-order"
            onClick={() => edit(true)}
          >
            Set the order
          </button>
        </>
      )}
      {!list.length &&
        items
          .filter((i) => !storage.includes(i))
          .map((i) => (
            <button key={i.id} className="mf" data-testid={"snow-" + i.id} onClick={() => pick(i)}>
              <i style={{ background: i.subLayerKey === "plow" ? "#2563eb" : "#db2777" }}>
                <CategoryIcon category="snow" />
              </i>
              <span>
                <b>{i.name}</b>
                <small>
                  {label(i.subLayerKey)}
                  {i.sqFt ? " · " + Math.round(i.sqFt).toLocaleString("en-US") + " sq ft" : ""}
                </small>
              </span>
            </button>
          ))}
      {!!storage.length && (
        <>
          <h4 className="mfh">Good to know</h4>
          {storage.map((i) => (
            <button className="mv-row" key={i.id} data-testid={"storage-" + i.id} onClick={() => pick(i)}>
              <span>
                {i.name}
                <small>{i.props.notes || i.props.note}</small>
              </span>
            </button>
          ))}
        </>
      )}
    </>
  );
}
type Step = { assetId: string; when: string };
function Editor({
  list,
  items,
  community,
  reload,
  close,
}: {
  list: Item[];
  items: Item[];
  community: string;
  reload: () => Promise<unknown>;
  close: () => void;
}) {
  const initial = list.map((i) => ({
    assetId: i.id,
    when: i.props.clearWhen || "",
  }));
  const [steps, set] = useState(initial),
    [saving, busy] = useState(false),
    [error, warn] = useState("");
  const dirty = JSON.stringify(steps) !== JSON.stringify(initial);
  useEffect(() => {
    if (!dirty) return;
    const before = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    const guard = (e: Event) => {
      if (e.target instanceof Element && e.target.closest('[data-testid="order-editor"]')) return;
      if (
        e.type === "click" &&
        e.target instanceof Element &&
        !e.target.closest('a,button,select,canvas,[role="option"]')
      )
        return;
      if (!confirm("Discard changes to the clearing order?")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.type === "popstate") history.forward();
      } else close();
    };
    window.addEventListener("beforeunload", before);
    document.addEventListener("click", guard, true);
    window.addEventListener("popstate", guard, true);
    return () => {
      window.removeEventListener("beforeunload", before);
      document.removeEventListener("click", guard, true);
      window.removeEventListener("popstate", guard, true);
    };
  }, [dirty, close]);
  function move(from: number, to: number) {
    if (from < 0 || from >= steps.length || !Number.isInteger(from)) return;
    const next = [...steps];
    next.splice(to, 0, ...next.splice(from, 1));
    set(next);
  }
  async function save() {
    busy(true);
    warn("");
    try {
      await api(`/api/communities/${encodeURIComponent(community)}/snow-order`, {
        method: "PUT",
        body: {
          steps: steps.map((s) => ({ ...s, when: s.when.trim() || null })),
        },
      });
      await reload();
      close();
    } catch {
      warn("Could not save the clearing order. Try again.");
    } finally {
      busy(false);
    }
  }
  return (
    <fieldset disabled={saving} data-testid="order-editor" className="mv-order">
      <legend>Set the order</legend>
      {steps.map(({ assetId, when }, n) => {
        const update = (value: string) =>
          set(steps.map((s, j): Step => (n === j ? { assetId, when: value } : s)));
        return (
          <div
            key={assetId}
            draggable
            data-testid={"drag-" + assetId}
            onDragStart={(e) => e.dataTransfer.setData("text/plain", String(n))}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              move(parseInt(e.dataTransfer.getData("text/plain")), n);
            }}
          >
            <b>
              {n + 1}. {items.find((i) => i.id === assetId)?.name}
            </b>
            <div className="mp-chips">
              {[-1, 1].map((d) => (
                <button
                  key={d}
                  data-testid={`move-${n}-${d}`}
                  disabled={!steps[n + d]}
                  onClick={() => move(n, n + d)}
                >
                  Move {d < 0 ? "up" : "down"}
                </button>
              ))}
              <button data-testid={"remove-" + n} onClick={() => set(steps.filter((_, j) => j !== n))}>
                Remove
              </button>
            </div>
            <label>
              When
              <input
                maxLength={60}
                value={when}
                data-testid={"when-" + n}
                onChange={(e) => update(e.target.value)}
              />
            </label>
            <div className="mp-chips">
              {["1 in or more", "2 in or more", "As needed"].map((v, j) => (
                <button key={v} data-testid={`when-${n}-${j}`} onClick={() => update(v)}>
                  {v}
                </button>
              ))}
            </div>
          </div>
        );
      })}
      <select
        aria-label="Add step"
        data-testid="add-step"
        value=""
        disabled={steps.length >= 100}
        onChange={(e) => set([...steps, { assetId: e.target.value, when: "" }])}
      >
        <option value="" disabled>
          Add step
        </option>
        {items
          .filter((i) => !steps.some((s) => s.assetId === i.id))
          .map((i) => (
            <option key={i.id} value={i.id}>
              {i.name}
            </option>
          ))}
      </select>
      {error && <p role="alert">{error}</p>}
      <button className="mv-action" disabled={!dirty} data-testid="save-order" onClick={save}>
        Save
      </button>
      <button
        data-testid="cancel-order"
        onClick={() => {
          if (!dirty || confirm("Discard changes to the clearing order?")) close();
        }}
      >
        Cancel
      </button>
    </fieldset>
  );
}
