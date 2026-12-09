import { Section } from "../ui/Section";
import type { DashboardActivityItem } from "./types";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function formatRelativeActivityTime(iso: string, nowMs = Date.now()): string {
  const date = new Date(iso);
  const ts = date.getTime();
  if (!Number.isFinite(ts)) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} h ago`;

  const now = new Date(nowMs);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;
  if (ts >= startOfYesterday && ts < startOfToday) return "Yesterday";

  return `${MONTHS[date.getMonth()]} ${date.getDate()}`;
}

export interface ActivityCardProps {
  items: DashboardActivityItem[];
}

export function ActivityCard({ items }: ActivityCardProps) {
  const openNotifications = () => {
    const btn = document.getElementById("notif-btn");
    if (btn && btn.getAttribute("aria-expanded") !== "true") {
      btn.click();
    }
  };

  return (
    <Section
      title="Recent activity"
      icon="clock"
      tone="gray"
      flush={items.length > 0}
      action={
        <button
          type="button"
          className="vrt-sec-action vrt-sec-action--btn"
          onClick={openNotifications}
          data-testid="button-activity-view-all"
        >
          View all
        </button>
      }
      className="vrt-dash-activity"
      headingId="dash-activity-heading"
      data-testid="section-activity"
    >
      {items.length === 0 ? (
        <div className="vrt-dash-empty-inline" data-testid="state-activity-empty">
          No recent activity.
        </div>
      ) : (
        <ul className="vrt-activity-list">
          {items.map((item, idx) => {
            const rel = formatRelativeActivityTime(item.at);
            const content = (
              <>
                <span className="vrt-activity-time">{rel}</span>
                <span className="vrt-activity-text">{item.text}</span>
              </>
            );
            return (
              <li key={`${item.at}-${idx}`} className="vrt-activity-li">
                {item.href ? (
                  <a
                    className="vrt-activity-row is-clickable"
                    href={item.href}
                    data-testid={`activity-row-${idx}`}
                  >
                    {content}
                  </a>
                ) : (
                  <div className="vrt-activity-row" data-testid={`activity-row-${idx}`}>
                    {content}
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
