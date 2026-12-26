import { CategoryTile } from "../synchub/CategoryTile";
import { PropertyBadge } from "../ui/PropertyBadge";
import type { DashboardResponse } from "./types";
import { summaryLine } from "./summary";
import { useLocation } from "wouter";
import { Icon, type IconName } from "../shell/icons";
import { AttentionItem } from "../ui/AttentionItem";
import { Section, type SectionTone } from "../ui/Section";
import { openTarget } from "./layers";
import type { DashboardNeedItem, NeedIcon } from "./types";

function mapNeedIcon(icon: NeedIcon): IconName {
  if (icon === "cal") return "calendar";
  return icon;
}

export interface NeedsCardProps {
  role: string;
  items: DashboardNeedItem[];
  activeId: string | null;
  onSelectProperty: (id: string) => void;
  onPersistFor: (id: string | null | undefined) => boolean;
}

export function StaffNeedsCard({ items, activeId, onSelectProperty, onPersistFor }: NeedsCardProps) {
  const [, setLocation] = useLocation();
  const title = "Needs you";
  const hasOverdue = items.some((i) => i.tone === "overdue");
  const tone: SectionTone = items.length === 0 ? "teal" : hasOverdue ? "red" : "amber";
  const sectionIcon: IconName = items.length === 0 ? "check" : "alert";

  const handleAction = (item: DashboardNeedItem) => {
    const href = item.action.href;
    const target = openTarget(item, activeId);
    if (href.startsWith("/schedule")) {
      if (target) onSelectProperty(target);
      setLocation(href);
      return;
    }
    if (href.startsWith("/web/")) {
      if (item.communityId) onPersistFor(item.communityId);
      window.location.assign(href);
      return;
    }
    setLocation(href);
  };

  return (
    <Section
      title={title}
      icon={sectionIcon}
      tone={tone}
      count={items.length}
      flush={items.length > 0}
      className="vrt-dash-needs"
      headingId="dash-needs-heading"
      data-testid="section-needs"
    >
      {items.length === 0 ? (
        <div className="vrt-dash-empty" data-testid="state-needs-empty">
          <div className="vrt-dash-empty-icon vrt-dash-empty-icon--teal" aria-hidden="true">
            <Icon name="check" size={20} />
          </div>
          <div className="vrt-dash-empty-title">You are all caught up</div>
          <p className="vrt-dash-empty-sub">Nothing is waiting on you. New items show up here first.</p>
        </div>
      ) : (
        <div>
          {items.map((item, idx) => {
            const primary = idx === 0;
            return (
              <AttentionItem
                key={item.key}
                icon={mapNeedIcon(item.icon)}
                tone={item.tone}
                title={item.title}
                detail={item.detail}
                data-testid={`need-item-${item.key}`}
                actions={
                  <button
                    type="button"
                    className={"btn btn-sm " + (primary ? "btn-primary" : "btn-secondary")}
                    onClick={() => handleAction(item)}
                    data-testid={`button-need-${item.key}`}
                  >
                    {item.action.label}
                  </button>
                }
              />
            );
          })}
        </div>
      )}
    </Section>
  );
}

export function Unavailable({ retry, testId = "retry-work" }: { retry: () => void; testId?: string }) {
  return (
    <div className="d-feedback" role="alert">
      Couldn't load your work orders{" "}
      <button className="btn btn-secondary" data-testid={testId} onClick={retry}>
        Try again
      </button>
    </div>
  );
}

type CustomerNeeds = Omit<NeedsCardProps, "items"> & {
  data: DashboardResponse;
  retry: () => void;
  expanded: Set<string> | null;
  setExpanded: (next: Set<string>) => void;
};
export function NeedsCard({
  role,
  activeId,
  onSelectProperty,
  onPersistFor,
  data,
  retry,
  expanded,
  setExpanded,
}: CustomerNeeds) {
  const [, navigate] = useLocation();
  const crew = role === "contractor";
  const { needsGroups, needs, needsTotal, crewFeaturesOff, workUnavailable } = data;
  const shown = expanded ?? new Set(needsGroups.slice(0, 1).map((g) => g.communityId));
  function toggle(id: string) {
    const next = new Set(shown);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setExpanded(next);
  }
  function go(communityId: string | null, href: string) {
    const target = openTarget({ communityId }, activeId);
    if (target) onSelectProperty(target);
    if (href.startsWith("/web/")) {
      onPersistFor(communityId);
      window.location.assign(href);
    } else navigate(href);
  }
  const safety = <span className="tag-ro">Safety</span>;
  const urgent =
    needsGroups.some((g) => g.safety || g.late) || needs.some((n) => n.safety || n.kind === "schedule");
  function rows(items: DashboardNeedItem[], id: string, moreWorkOrders: number, name?: string) {
    return (
      <>
        {items.map((n) => (
          <button
            key={n.key}
            className="d-line"
            data-testid={"button-need-" + n.key}
            onClick={() => go(n.communityId, n.action.href)}
          >
            {n.category ? (
              <CategoryTile row={{ category: n.category }} />
            ) : (
              <span className={"sh-tile " + n.kind}>
                <Icon name={n.kind === "invoice" ? "dollar" : "calendar"} />
              </span>
            )}
            <span className="d-copy">
              <b>
                {n.title} {n.safety && safety}
              </b>
              <small>
                <strong>{n.action.label}</strong> · {n.detail}
              </small>
            </span>
          </button>
        ))}
        {moreWorkOrders > 0 && (
          <button className="d-more" data-testid={"more-" + id} onClick={() => go(id, "/synchub?filter=needs_me")}>
            {moreWorkOrders} more {activeId ? "in SyncHub" : `at ${name}`}
          </button>
        )}
      </>
    );
  }

  return (
    <Section
      className="vrt-dash-needs vrt-hub"
      title={crew ? "Your work" : "Needs you"}
      icon={needsTotal || workUnavailable ? "alert" : "check"}
      tone={urgent ? "red" : needsTotal || workUnavailable ? "amber" : "teal"}
      count={workUnavailable || crewFeaturesOff ? undefined : needsTotal}
      flush
      headingId="dash-needs-heading"
      data-testid="section-needs"
    >
      {workUnavailable && <Unavailable retry={retry} />}
      {crewFeaturesOff ? (
        <div className="vrt-dash-empty" data-testid="crew-off">
          <b>Crew features are off.</b>
          <p>
            Your company isn't using crew features in VRTSync right now. Ask your Account Manager about your work.
          </p>
        </div>
      ) : !needsTotal && !workUnavailable ? (
        <div className="vrt-dash-empty" data-testid="state-needs-empty">
          <div className="vrt-dash-empty-icon vrt-dash-empty-icon--teal">
            <Icon name="check" />
          </div>
          <b>{crew ? "No open work." : "You are all caught up."}</b>
          <p className="vrt-dash-empty-sub">
            {crew
              ? "New work from your Account Manager shows up here."
              : "Nothing is waiting on you. New items show up here first."}
          </p>
        </div>
      ) : activeId ? (
        rows(needs, activeId, needsGroups[0]?.moreWorkOrders ?? 0)
      ) : (
        needsGroups.map((g) => {
          const id = g.communityId,
            show = shown.has(id);
          return (
            <div key={id} className="d-group">
              <button
                className="d-line d-group-head"
                data-testid={`group-${id}`}
                aria-expanded={show}
                onClick={() => toggle(id)}
              >
                <PropertyBadge id={id} name={g.name} />
                <span className="d-copy">
                  <b>
                    {g.name} {!!g.safety && safety}
                  </b>
                  <small>{summaryLine(g.summary)}</small>
                </span>
                <span className={"d-pill " + (g.safety || g.late ? "urgent" : "")}>{g.total}</span>
                <Icon name="caret" size={14} />
              </button>
              {show &&
                rows(
                  needs.filter((n) => n.communityId === id),
                  id,
                  g.moreWorkOrders,
                  g.name,
                )}
            </div>
          );
        })
      )}
    </Section>
  );
}
