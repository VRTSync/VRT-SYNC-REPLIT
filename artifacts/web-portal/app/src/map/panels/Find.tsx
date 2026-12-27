import { useState, useRef } from "react";
import { groups, label } from "../kinds";
import type { Entry } from "../state";
import type { Item } from "../data";
import { Icon } from "../../shell/icons";
import { ItemRow, WorkRow } from "./Rows";
export const title = (a: Entry) => ("title" in a ? `#${a.number} ${a.title}` : a.name);
export const detail = (a: Entry) => ("title" in a ? a.status.label : label(a.type));
export function Find({
  entries,
  pick,
  suggest,
  tint,
}: {
  tint: (i: Item) => string;
  suggest?: () => void;
  entries: Entry[];
  pick: (i: Entry) => void;
}) {
  const [q, set] = useState(""),
    [idx, setIdx] = useState(-1),
    [type, filter] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const keys = [...new Set(entries.map((i) => ("props" in i ? i.type : "work")))].slice(0, 4);
  const category = (i: Entry) => ("props" in i ? i.layerKey : "work");
  const order = [...Object.keys(groups), "work"];
  const results = entries
    .filter(
      (i) =>
        (!type || type === ("props" in i ? i.type : "work")) &&
        [title(i), detail(i), i.type, ...("props" in i ? Object.values(i.props) : [i.locationText, i.number])]
          .join(" ")
          .toLowerCase()
          .includes(q.trim().toLowerCase()),
    )
    .sort((a, b) => order.indexOf(category(a)) - order.indexOf(category(b)));
  const rows = results.slice(0, 30);
  return (
    <>
      <div className="mfs">
        <Icon name="search" size={15} />
        <input
          ref={input}
          data-testid="map-search"
          type="search"
          aria-label="Find a mapped item or work order"
          placeholder="Tree, zone, #1052"
          value={q}
          onChange={(e) => {
            set(e.target.value);
            filter("");
            setIdx(-1);
          }}
          onKeyDown={(e) => {
            if (!rows.length) return;
            if (e.key === "Enter") pick(rows[idx] || rows[0]);
            if (["ArrowDown", "ArrowUp"].includes(e.key)) {
              e.preventDefault();
              const n =
                e.key === "ArrowDown" ? (idx + 1) % rows.length : idx <= 0 ? rows.length - 1 : idx - 1;
              setIdx(n);
              document.getElementById("mp-result-" + n)?.scrollIntoView({ block: "nearest" });
            }
          }}
        />
      </div>
      <div className="mqk">
        {keys.map((k) => (
          <button
            data-testid={"quick-" + k}
            key={k}
            aria-pressed={type === k}
            onClick={() => {
              filter(type === k ? "" : k);
              set("");
              setIdx(-1);
              input.current?.focus();
            }}
          >
            {label(k)}
          </button>
        ))}
      </div>
      {Object.entries({ ...groups, work: "Work orders" } as Record<string, string>).map(([key, name]) => {
        const list = rows.filter((i) => ("props" in i ? i.layerKey : "work") === key);
        return list.length ? (
          <div key={key}>
            <h4 className="mfh">{name}</h4>
            {list.map((i) => {
              const row = {
                id: "mp-result-" + rows.indexOf(i),
                "data-testid": "find-" + i.id,
                "aria-pressed": rows.indexOf(i) === idx,
                pick: () => pick(i),
              };
              return "title" in i ? (
                <WorkRow key={i.id} work={i} {...row} />
              ) : (
                <ItemRow key={i.id} item={i} tint={tint(i)} {...row} />
              );
            })}
          </div>
        ) : null;
      })}
      {!rows.length && (
        <p className="mnone">
          Nothing matches “{q}”{" "}
          {suggest && (
            <button data-testid="find-suggest" onClick={suggest}>
              Suggest a change
            </button>
          )}
        </p>
      )}
      {results.length > 30 && <p className="mhint">Showing the first 30. Type to narrow it down.</p>}
    </>
  );
}
