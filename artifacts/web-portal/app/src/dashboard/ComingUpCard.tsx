import { PropertyBadge } from "../ui/PropertyBadge";
import { Link, useLocation } from "wouter";
import { isStaff } from "../session";
import { Section } from "../ui/Section";
import { openTarget } from "./layers";
import type { DashboardComingItem } from "./types";

export interface ComingUpCardProps {
  role: string;
  items: DashboardComingItem[];
  activeId: string | null;
  onSelectProperty: (id: string) => void;
  onPersistFor: (id: string | null | undefined) => boolean;
}

export function ComingUpCard({ role, items, activeId, onSelectProperty, onPersistFor }: ComingUpCardProps) {
  const [, setLocation] = useLocation();
  const staff = isStaff(role);

  const headerAction = staff ? (
    <a className="vrt-sec-action" href="/web/admin/communities" data-testid="link-coming-up-header">
      Communities
    </a>
  ) : role === "contractor" ? (
    <Link className="vrt-sec-action" href="/synchub" data-testid="link-coming-up-header">
      My work
    </Link>
  ) : (
    <Link className="vrt-sec-action" href="/schedule" data-testid="link-coming-up-header">
      Schedule
    </Link>
  );

  const handleRowClick = (item: DashboardComingItem) => {
    if (!item.href) return;
    const target = openTarget(item, activeId);
    if (item.href.startsWith("/schedule") || item.href.startsWith("/synchub")) {
      if (target) onSelectProperty(target);
      setLocation(item.href);
      return;
    }
    if (item.href.startsWith("/web/")) {
      if (item.communityId) onPersistFor(item.communityId);
      window.location.assign(item.href);
      return;
    }
    setLocation(item.href);
  };

  return (
    <Section
      title="Coming up"
      icon="calendar"
      tone="teal"
      action={headerAction}
      flush={items.length > 0}
      className="vrt-dash-coming"
      headingId="dash-coming-heading"
      data-testid="section-coming-up"
    >
      {items.length === 0 ? (
        <div className="vrt-dash-empty-inline" data-testid="state-coming-up-empty">
          {role === "contractor" ? "Nothing planned." : "Nothing scheduled in the next 30 days."}
        </div>
      ) : (
        <ul className="vrt-coming-list">
          {items.map((item, idx) => {
            const inner = (
              <>
                <span className="vrt-coming-when">
                  <span className="vrt-coming-when-main">{item.when}</span>
                  {item.whenSub && <span className="vrt-coming-when-sub">{item.whenSub}</span>}
                </span>
                <span className="vrt-coming-body">
                  <span className="vrt-coming-text">{item.text}</span>
                  <span className="vrt-coming-source">
                    {!staff && !activeId && item.propertyName && item.communityId ? (
                      <>
                        <PropertyBadge name={item.propertyName} id={item.communityId} size={20} />
                        {item.propertyName}
                      </>
                    ) : (
                      item.source
                    )}
                  </span>
                </span>
              </>
            );
            const rowCls = `vrt-coming-row vrt-tone--${item.tone}`;
            return (
              <li key={`${item.when}-${item.text}-${idx}`} className="vrt-coming-li">
                {item.href ? (
                  <button
                    type="button"
                    className={`${rowCls} is-clickable`}
                    onClick={() => handleRowClick(item)}
                    data-testid={`coming-row-${idx}`}
                  >
                    {inner}
                  </button>
                ) : (
                  <div className={rowCls} data-testid={`coming-row-${idx}`}>
                    {inner}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}
