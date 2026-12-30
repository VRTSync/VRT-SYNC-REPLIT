import { COMMUNITY_GROUPS, inCommunity, color, layerName } from "../kinds";
import type { Data, Scene } from "../data";
const nf = (n: number) => Math.round(n).toLocaleString("en-US");
/** Everything on the grounds that isn't irrigation, trees or snow, in the order staff keep the types. */
export function communityRows(data: Data, scene: Scene) {
  const rows = new Map<
    string,
    { key: string; group: string; ids: string[]; count: number; area: number; color: string }
  >();
  for (const l of data.layers) {
    if (!inCommunity(l)) continue;
    const items = data.items.filter((i) => data.ids.get(i.id) === l.id);
    const count = scene.counts.get(l.id) ?? items.length;
    if (!count) continue;
    const row = rows.get(l.subLayerKey) ?? {
      key: l.subLayerKey,
      group: "",
      ids: [],
      count: 0,
      area: 0,
      color: color(l.subLayerKey, l.color),
    };
    row.group = COMMUNITY_GROUPS.find((g) => g.holds(l))?.label ?? "";
    row.ids.push(l.id);
    row.count += count;
    row.area += items.reduce((n, i) => n + (i.sqFt || 0), 0);
    rows.set(row.key, row);
  }
  const at = (k: string) => data.types?.findIndex((t) => t.subLayerKey === k) ?? 0;
  return [...rows.values()].sort((a, b) => at(a.key) - at(b.key));
}
export function Community({
  rows,
  filter,
  choose,
}: {
  rows: ReturnType<typeof communityRows>;
  filter: string;
  choose: (key: string, ids: string[]) => void;
}) {
  const used = COMMUNITY_GROUPS.filter((g) => rows.some((r) => r.group === g.label));
  return (
    <>
      {used.map((g) => (
        <section key={g.key}>
          {used.length > 1 && <h4 className="mfh">{g.label}</h4>}
          {rows
            .filter((r) => r.group === g.label)
            .map((r) => (
              <button
                key={r.key}
                className={"mbr" + (filter && filter !== r.key ? " dim" : "")}
                aria-pressed={filter === r.key}
                data-testid={"community-" + r.key}
                onClick={() =>
                  filter === r.key
                    ? choose(
                        "",
                        rows.flatMap((x) => x.ids),
                      )
                    : choose(r.key, r.ids)
                }
              >
                <i style={{ background: r.color }} />
                <span>
                  <b>{layerName(r.key)}</b>
                </span>
                <small>{r.area ? nf(r.area) + " sq ft" : nf(r.count)}</small>
              </button>
            ))}
        </section>
      ))}
      <p className="mhint">
        {filter ? "Click it again to show everything." : "Click a line to show only that on the map."}
      </p>
    </>
  );
}
