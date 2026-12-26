import { useState } from "react";
import type { treeGroups } from "../trees";
import type { Item } from "../data";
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
  const all = { key: "Other kinds", list: other.flatMap((r) => r.list), color: other[0]?.color };
  const max = Math.max(...rows.map((r) => r.list.length), all.list.length);
  function row({ key, list, color }: (typeof rows)[number]) {
    return (
      <button
        className="mv-row"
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
            <u style={{ background: color, width: (list.length / max) * 100 + "%" }} />
          </em>
        </span>
        {list.length}
      </button>
    );
  }
  return (
    <>
      {choices.length > 1 && (
        <nav>
          {choices.map((c) => (
            <button key={c} data-testid={"tree-by-" + c} aria-pressed={by === c} onClick={() => change(c)}>
              {c}
            </button>
          ))}
        </nav>
      )}
      {rows.slice(0, 10).map(row)}
      {!!other.length && (
        <>
          {row(all)}
          <button data-testid="other-kinds" aria-expanded={open} onClick={() => set(!open)}>
            {open ? "Hide" : "Show"} other kinds
          </button>
          {open && other.map(row)}
        </>
      )}
      <small>
        {filter ? "Click it again to show every tree." : "Click a line to show only those trees."}
      </small>
      {!!worth.length && (
        <>
          <h4>Worth a look</h4>
          {worth.map((i) => (
            <button key={i.id} className="mv-row" data-testid={"worth-" + i.id} onClick={() => pick(i)}>
              {i.name} · {i.props.condition}
            </button>
          ))}
        </>
      )}
    </>
  );
}
