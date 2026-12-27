import { useState, useRef } from "react";
import { group, groups, label } from "../kinds";
import type { Entry } from "../state";
import { units, type Item } from "../data";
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
  /** With the unit number, when that is what was searched for. */
  pick: (i: Entry, unit?: string) => void;
}) {
  const [q, set] = useState(""),
    [idx, setIdx] = useState(-1),
    [type, filter] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const keys = [...new Set(entries.map((i) => ("props" in i ? i.type : "work")))].slice(0, 4);
  const category = (i: Entry) => ("props" in i ? group(i).key : "work");
  const order = [...Object.keys(groups), "work"];
  const wanted = q
    .trim()
    .match(/^(?:unit\s*#?\s*|#)?([a-z]?\d{1,5}[a-z]?)$/i)?.[1]
    .toLowerCase();
  const home =
    wanted && !type
      ? entries.filter((i) => "props" in i && units(i).some((u) => u.toLowerCase() === wanted))
      : [];
  const results = (home.length && /^unit/i.test(q.trim()) ? home : entries)
    .filter(
      (i) =>
        (!type || type === ("props" in i ? i.type : "work")) &&
        (home.includes(i) ||
          [
            title(i),
            detail(i),
            i.type,
            "props" in i ? group(i).label : "",
            ...("props" in i ? Object.values(i.props) : [i.locationText, i.number]),
          ]
            .join(" ")
            .toLowerCase()
            .includes(q.trim().toLowerCase())),
    )
    .sort(
      (a, b) =>
        Number(home.includes(b)) - Number(home.includes(a)) ||
        order.indexOf(category(a)) - order.indexOf(category(b)),
    );
  const rows = results.slice(0, 30);
  const open = (i: Entry) => pick(i, home.includes(i) ? wanted : undefined);
  const sections = Object.entries({ ...groups, work: "Work orders" } as Record<string, string>);
  if (home.length)
    sections.sort((a, b) => Number(b[0] === category(home[0])) - Number(a[0] === category(home[0])));
  return (
    <>
      <div className="mfs">
        <Icon name="search" size={15} />
        <input
          ref={input}
          data-testid="map-search"
          type="search"
          aria-label="Find a mapped item or work order"
          placeholder={
            entries.some((i) => "props" in i && i.props.units) ? "Unit 204, tree, #1052" : "Tree, zone, #1052"
          }
          value={q}
          onChange={(e) => {
            set(e.target.value);
            filter("");
            setIdx(-1);
          }}
          onKeyDown={(e) => {
            if (!rows.length) return;
            if (e.key === "Enter") open(rows[idx] || rows[0]);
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
      {sections.map(([key, name]) => {
        const list = rows.filter((i) => category(i) === key);
        return list.length ? (
          <div key={key}>
            <h4 className="mfh">{name}</h4>
            {!!home.length && key === category(home[0]) && (
              <p className="mhint" data-testid="find-unit">
                Unit {wanted!.toUpperCase()} is in {home.map(title).join(", ")}
              </p>
            )}
            {list.map((i) => {
              const row = {
                id: "mp-result-" + rows.indexOf(i),
                "data-testid": "find-" + i.id,
                "aria-pressed": rows.indexOf(i) === idx,
                pick: () => open(i),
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
