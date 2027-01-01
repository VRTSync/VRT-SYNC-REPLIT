import { Link } from "wouter";
import { CategoryIcon } from "../synchub/CategoryTile";
import { Section } from "../ui/Section";
import { StatStrip } from "../ui/StatStrip";
import type { counted, Count, Group } from "./inventory";
const ICON = { community: "buildings", irrigation: "irrigation", trees: "tree", snow: "snow" };
const n = (v: number) => Math.round(v).toLocaleString("en-US");
export function OnTheProperty({ c, id }: { c: ReturnType<typeof counted>; id: string }) {
  const find = (g: string, name: string) => c.groups.find((x) => x.key === g)?.rows.find((r) => r.name === name);
  const lawn = find("community", "Lawn"),
    beds = find("community", "Beds"),
    zones = find("irrigation", "Zones");
  if (!c.groups.length)
    return (
      <Section title="On the property" icon="map" tone="teal">
        <div className="usr-empty">
          <div className="usr-empty-title">Nothing is mapped yet</div>
          <div className="usr-empty-sub">VRTSync is still mapping this property. The counts show up here when it's done.</div>
        </div>
      </Section>
    );
  return (
    <div className="rp-body">
      <StatStrip
        data-testid="inventory-counts"
        items={[
          { value: lawn ? n(lawn.sqFt) : 0, label: "Lawn, sq ft", tone: "done" },
          { value: beds ? n(beds.sqFt) : 0, label: "Beds, sq ft", tone: "count" },
          { value: n(c.trees), label: "Trees", tone: "count2" },
          { value: zones ? n(zones.count) : 0, label: "Irrigation zones", tone: "open" },
        ]}
      />
      <div className="rp-grid">
        {c.groups.map((g) => <Card key={g.key} g={g} id={id} />)}
      </div>
    </div>
  );
}
function Card({ g, id }: { g: Group; id: string }) {
  const most = Math.max(...g.rows.map((r) => r.count));
  return (
    <Section title={g.label} icon={<CategoryIcon category={ICON[g.key]} />} tone={g.key === "snow" ? "navy" : "teal"} flush data-testid={"inventory-" + g.key}
      action={<Link className="rp-link" href={`/map?community=${id}&view=${g.view.toLowerCase()}`}>See on the map</Link>}>
      <ul className={"rp-list" + (g.key === "trees" ? " is-bars" : "")}>
        {g.rows.map((r) => <Line key={r.name} r={r} most={g.key === "trees" ? most : 0} />)}
      </ul>
    </Section>
  );
}
const Line = ({ r, most }: { r: Count; most: number }) => (
  <li>
    <span>{r.name}</span>
    {most > 0 && <i aria-hidden="true"><em style={{ width: `${(r.count / most) * 100}%`, background: r.color }} /></i>}
    {r.sqFt > 0 && <small>{r.count.toLocaleString("en-US")} {r.count === 1 ? "area" : "areas"}</small>}
    <b>{r.sqFt > 0 ? n(r.sqFt) + " sq ft" : r.count.toLocaleString("en-US")}</b>
  </li>
);
