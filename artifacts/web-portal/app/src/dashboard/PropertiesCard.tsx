import { CategoryIcon } from "../synchub/CategoryTile";
import { CATEGORIES, CATEGORY_LABEL } from "../synchub/model";
import { PropertyBadge } from "../ui/PropertyBadge";
import { mapPicture, propertyOrder } from "./summary";
import { useMemo, useState } from "react";
import { isStaff } from "../session";
import { Icon } from "../shell/icons";
import { Section } from "../ui/Section";
import type { DashboardProperty } from "./types";

function plural(n: number, singular: string, pluralWord: string): string {
  return `${n} ${n === 1 ? singular : pluralWord}`;
}

export interface PropertiesCardProps {
  token: string;
  role: string;
  properties: DashboardProperty[];
  onSelectProperty: (id: string) => void;
}

export function PropertiesCard({ token, role, properties, onSelectProperty }: PropertiesCardProps) {
  const [query, setQuery] = useState("");
  const [all, setAll] = useState(false);
  const staff = isStaff(role);

  const sorted = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q ? properties.filter((p) => p.name.toLowerCase().includes(q)) : properties;
    return [...list].sort(staff ? (a, b) => a.name.localeCompare(b.name) : propertyOrder);
  }, [properties, query, staff]);

  return (
    <Section
      title="Your properties"
      icon="home"
      tone="navy"
      count={properties.length}
      className="vrt-dash-props"
      headingId="dash-props-heading"
      data-testid="section-properties"
    >
      <div className="vrt-props-search">
        <Icon name="search" size={15} />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Find a property"
          aria-label="Find a property"
          data-testid="input-find-property"
        />
      </div>
      {sorted.length === 0 ? (
        <div className="vrt-dash-empty-inline" data-testid="state-properties-empty">
          {query.trim() ? "No properties match your search." : "No properties assigned yet."}
        </div>
      ) : !staff ? (
        <>
          <div className="d-properties vrt-hub" data-testid="list-properties">
            {sorted.slice(0, all || query.trim() ? undefined : 6).map((p) => (
              <Property key={p.id} p={p} token={token} crew={role === "contractor"} select={onSelectProperty} />
            ))}
          </div>
          {!all && !query.trim() && sorted.length > 6 && (
            <button className="d-more" onClick={() => setAll(true)} data-testid="all-cards">
              Show all {sorted.length} properties
            </button>
          )}
        </>
      ) : (
        <div className="vrt-props-grid" data-testid="list-properties">
          {sorted.map((p) => {
            return (
              <div key={p.id} className="vrt-prop-row" data-testid={`property-row-${p.id}`}>
                <div className="vrt-prop-info">
                  <div className="vrt-prop-name">
                    <span>{p.name}</span>
                  </div>
                  <div className="vrt-prop-meta">
                    <span>
                      {plural(p.assetCount, "asset", "assets")} · {plural(p.layerCount, "layer", "layers")}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => onSelectProperty(p.id)}
                  data-testid={`button-open-property-${p.id}`}
                >
                  Open
                </button>
              </div>
            );
          })}
        </div>
      )}
    </Section>
  );
}

function Property({
  p,
  token,
  crew,
  select,
}: {
  p: DashboardProperty;
  token: string;
  crew: boolean;
  select: (id: string) => void;
}) {
  const [failed, setFailed] = useState<string>();
  const src = mapPicture(p.bounds, token);
  const { work: w, schedule: s } = p;
  return (
    <button data-testid={"button-open-property-" + p.id} className="d-property" onClick={() => select(p.id)}>
      <span className="d-picture">
        {src && failed !== src && (
          <img
            src={src}
            loading="lazy"
            alt=""
            referrerPolicy="strict-origin-when-cross-origin"
            onError={() => setFailed(src)}
          />
        )}
        <span className={"d-pill " + (!w ? "missing" : w.needsYou ? "urgent" : "clear")}>
          {!w ? (
            "Work orders unavailable"
          ) : w.needsYou ? (
            <>
              {w.safety > 0 && <Icon name="alert" size={13} />}
              {w.needsYou} {crew ? "for your crew" : w.needsYou === 1 ? "needs you" : "need you"}
            </>
          ) : (
            "All clear"
          )}
        </span>
      </span>
      <span className="d-place">
        <PropertyBadge id={p.id} name={p.name} size={46} />
        <span className="d-copy">
          <b>{p.name}</b>
          <small>{p.city}</small>
        </span>
      </span>
      {!crew && (
        <span className="d-figures">
          <span>
            {w ? (
              <>
                <b>{w.open}</b> open work order{w.open === 1 ? "" : "s"}
              </>
            ) : (
              "Work orders unavailable"
            )}
          </span>
          {s.overdue ? (
            <span className="vrt-prop-overdue">
              <b>{s.overdue}</b> service{s.overdue === 1 ? "" : "s"} overdue
            </span>
          ) : s.pastWindow ? (
            <span className="vrt-prop-wait">
              <b>{s.pastWindow}</b> past its window
            </span>
          ) : s.countedTotal ? (
            <span>
              <b>
                {s.doneThisYear} of {s.countedTotal}
              </b>{" "}
              services done
            </span>
          ) : (
            <span>No contract services</span>
          )}
        </span>
      )}
      <span className="d-foot">
        {w &&
          (w.open
            ? CATEGORIES.filter((c) => w.byCategory[c]).map((c) => (
                <span key={c} className={"cat-" + c} aria-label={`${CATEGORY_LABEL[c]}: ${w.byCategory[c]}`}>
                  <CategoryIcon category={c} />
                  {w.byCategory[c]}
                </span>
              ))
            : "No open work")}
        <strong>Open ›</strong>
      </span>
    </button>
  );
}
