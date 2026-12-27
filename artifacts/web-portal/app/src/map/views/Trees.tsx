import { useState } from "react";
import type { treeGroups } from "../trees";
import type { Item } from "../data";
import { CategoryIcon } from "../../synchub/CategoryTile";
export function Trees({
  model,
  by,
  change,
  filter,
  choose,
  pick,
}: {
  model: ReturnType<typeof treeGroups>;
  by: string;
  change: (s: string) => void;
  filter: string;
  choose: (s: string) => void;
  pick: (i: Item) => void;
}) {
  const [open, set] = useState(false);
  const { choices, rows, worth } = model;
  const other = rows.slice(10);
  const all = {
    key: "Other kinds",
    list: other.flatMap((r) => r.list),
    color: other[0]?.color,
  };
  const max = Math.max(...rows.map((r) => r.list.length), all.list.length);
  function row({ key, list, color }: (typeof rows)[number]) {
    return (
      <button
        className={"mbr" + (filter && filter !== key ? " dim" : "")}
        key={key}
        data-testid={"tree-filter-" + key}
        aria-pressed={filter === key}
        onClick={() => {
          choose(filter === key ? "" : key);
          if (key === all.key) set(true);
        }}
      >
        <i style={{ background: color }} />
        <span>
          <b>{key}</b>
          <em>
            <u
              style={{
                background: color,
                width: (list.length / max) * 100 + "%",
              }}
            />
          </em>
        </span>
        <small>{list.length}</small>
      </button>
    );
  }
  return (
    <>
      {choices.length > 1 && (
        <div className="mseg">
          {choices.map((c) => (
            <button key={c} data-testid={"tree-by-" + c} aria-pressed={by === c} onClick={() => change(c)}>
              {c}
            </button>
          ))}
        </div>
      )}
      {rows.slice(0, 10).map(row)}
      {!!other.length && (
        <>
          {row(all)}
          <button className="mlink" data-testid="other-kinds" aria-expanded={open} onClick={() => set(!open)}>
            {open ? "Hide" : "Show"} other kinds
          </button>
          {open && other.map(row)}
        </>
      )}
      <p className="mhint">
        {filter ? "Click it again to show every tree." : "Click a line to show only those trees."}
      </p>
      {!!worth.length && (
        <>
          <h4 className="mfh">Worth a look</h4>
          {worth.map((i) => (
            <button key={i.id} className="mf" data-testid={"worth-" + i.id} onClick={() => pick(i)}>
              <i
                style={{
                  background: /poor|dead/i.test(i.props.condition) ? "#f43f5e" : "#d99a1c",
                }}
              >
                <CategoryIcon category="tree" />
              </i>
              <span>
                <b>{i.name}</b>
                <small>{i.props.condition} condition</small>
              </span>
            </button>
          ))}
        </>
      )}
    </>
  );
}
