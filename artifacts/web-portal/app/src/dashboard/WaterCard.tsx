import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { api } from "../api";
import { recent, together } from "../reports/water";
import { Icon } from "../shell/icons";
import { PropertyBadge } from "../ui/PropertyBadge";
import { Section } from "../ui/Section";
import { Mini } from "../water/Graph";
import { big, MONTHS, words, type Flag, type Water } from "../water/model";
import { useWater } from "../water/useWater";
import "../styles/water.css";

const why = (f: Flag) => (f.pct === null ? "water used, none the year before" : `${f.pct}% more than last ${MONTHS[f.m]}`);

/** Water for the open property. It stays away until there are bills, so nobody sees an empty box. */
export function WaterCard({ id }: { id: string }) {
  const w = useWater(id).data,
    // An odd answer hides this card. It must never take the Dashboard down with it.
    t = w?.meters ? together(w) : undefined;
  if (!w || !t) return null;
  const look = recent(w);
  return (
    <Section title="Water" icon="water" tone="teal" flush className="dw-card" data-testid="dash-water" action={<Link className="vrt-sec-action" href="/water" data-testid="dash-water-open">Open Water</Link>}>
      <div className="dw-body">
        <p>
          <b>{big(t.total)} gallons</b> in {t.year}
          <small>{t.c.pct === null ? `No ${t.year - 1} bills to compare with yet` : `${words(t.c.pct).replace(/^t/, "T")} the same months of ${t.year - 1}`}</small>
        </p>
        <Mini meter={t.meter} year={t.year} by="gallons" />
      </div>
      {look.length > 0 && (
        <Link href="/water" className="dw-look" data-testid="dash-water-look">
          <Icon name="alert" size={18} />
          <span><b>{look[0].meter.name}, {MONTHS[look[0].m]}</b><small>{why(look[0])}{look.length > 1 ? `, and ${look.length - 1} more` : ""}</small></span>
        </Link>
      )}
    </Section>
  );
}

type All = { properties: (Water & { id: string; name: string })[] };
/** All properties: only the ones with unusual water. Nothing unusual, nothing shown. */
export function WaterWatch({ select }: { select: (id: string) => void }) {
  const q = useQuery({ queryKey: ["water", "all"], queryFn: ({ signal }) => api<All>("/api/app/water/all", { signal }) });
  const rows = (q.data?.properties ?? []).map((p) => ({ p, look: recent(p) })).filter((r) => r.look.length);
  if (!rows.length) return null;
  return (
    <Section title="Water worth a look" icon="water" tone="amber" count={rows.length} flush className="dw-watch" data-testid="dash-water-watch">
      {rows.map(({ p, look }) => (
        <Link key={p.id} href="/water" className="dw-row" onClick={() => select(p.id)}>
          <PropertyBadge name={p.name} id={p.id} size={34} />
          <span><b>{p.name}</b><small>{look[0].meter.name}, {MONTHS[look[0].m]}: {why(look[0])}{look.length > 1 ? `, and ${look.length - 1} more` : ""}</small></span>
                  </Link>
      ))}
    </Section>
  );
}
