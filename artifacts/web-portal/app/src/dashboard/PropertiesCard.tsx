import { useMemo, useState } from "react";
import { isStaff } from "../session";
import { Icon } from "../shell/icons";
import { Section } from "../ui/Section";
import type { DashboardProperty } from "./types";

function plural(n: number, singular: string, pluralWord: string): string {
  return `${n} ${n === 1 ? singular : pluralWord}`;
}

export interface PropertiesCardProps {
  role: string;
  properties: DashboardProperty[];
  onSelectProperty: (id: string) => void;
}

export function PropertiesCard({ role, properties, onSelectProperty }: PropertiesCardProps) {
  const [query, setQuery] = useState("");
  const staff = isStaff(role);

  const sorted = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? properties.filter((p) => p.name.toLowerCase().includes(q))
      : properties;
    return [...list].sort((a, b) => {
      if (!staff) {
        if (b.schedule.overdue !== a.schedule.overdue) {
          return b.schedule.overdue - a.schedule.overdue;
        }
        if (b.schedule.open !== a.schedule.open) {
          return b.schedule.open - a.schedule.open;
        }
      }
      return a.name.localeCompare(b.name);
    });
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
      ) : (
        <div className="vrt-props-grid" data-testid="list-properties">
          {sorted.map((p) => {
            const hasOverdue = !staff && p.schedule.overdue > 0;
            return (
              <div key={p.id} className="vrt-prop-row" data-testid={`property-row-${p.id}`}>
                <div className="vrt-prop-info">
                  <div className="vrt-prop-name">
                    {hasOverdue && <span className="vrt-prop-dot" aria-hidden="true" />}
                    <span>{p.name}</span>
                  </div>
                  <div className="vrt-prop-meta">
                    {staff ? (
                      <span>
                        {plural(p.assetCount, "asset", "assets")} · {plural(p.layerCount, "layer", "layers")}
                      </span>
                    ) : p.schedule.overdue > 0 || p.schedule.pastWindow > 0 || p.schedule.open > 0 ? (
                      <>
                        {p.schedule.overdue > 0 && (
                          <strong className="vrt-prop-overdue">{p.schedule.overdue} overdue</strong>
                        )}
                        {p.schedule.overdue === 0 && p.schedule.pastWindow > 0 && (
                          <strong className="vrt-prop-wait">{p.schedule.pastWindow} past window</strong>
                        )}
                        {(p.schedule.overdue > 0 || p.schedule.pastWindow > 0) && p.schedule.open > 0 && (
                          <span> · </span>
                        )}
                        {p.schedule.open > 0 && <span>{p.schedule.open} open now</span>}
                      </>
                    ) : (
                      <span className="vrt-prop-muted">Nothing open</span>
                    )}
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
