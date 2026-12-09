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

export function NeedsCard({
  role,
  items,
  activeId,
  onSelectProperty,
  onPersistFor,
}: NeedsCardProps) {
  const [, setLocation] = useLocation();
  const isCrew = role === "contractor";
  const isBoard = role === "hoa_member";

  const title = isCrew ? "Today" : isBoard ? "What is happening" : "Needs you";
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
          <div className="vrt-dash-empty-title">
            {isCrew ? "No work today" : "You are all caught up"}
          </div>
          <p className="vrt-dash-empty-sub">
            {isCrew
              ? "Check your tasks for the rest of the week."
              : "Nothing is waiting on you. New items show up here first."}
          </p>
        </div>
      ) : (
        <div>
          {items.map((item, idx) => {
            const primary = !isBoard && idx === 0;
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
