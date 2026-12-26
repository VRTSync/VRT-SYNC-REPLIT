import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { Icon, type IconName } from "../shell/icons";
import { PropertyBadge } from "../ui/PropertyBadge";
import { CategoryTile } from "../synchub/CategoryTile";
import type { ActivityGroup } from "./types";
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

const day = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Denver",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const icons: Record<DashboardActivityItem["kind"], IconName | "speech" | "dot"> = {
  new: "plus",
  approved: "check",
  acknowledged: "check",
  done: "check",
  price: "dollar",
  message: "speech",
  declined: "alert",
  reopened: "alert",
  other: "dot",
  moved: "dot",
};
function Mark({ kind }: { kind: DashboardActivityItem["kind"] }) {
  const icon = icons[kind];
  return (
    <span className={"d-mark " + icon} role="img" aria-label={kind}>
      {icon === "speech" ? (
        <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.6">
          <path d="M2 2h12v9H7l-4 3v-3H2Z" />
        </svg>
      ) : icon === "dot" ? (
        "•"
      ) : (
        <Icon name={icon} size={12} />
      )}
    </span>
  );
}

export function ActivityCard({
  groups,
  single,
  today,
  select,
}: {
  groups: ActivityGroup[];
  single: boolean;
  today: string;
  select: (id: string) => void;
}) {
  const [, navigate] = useLocation();
  const qc = useQueryClient();
  function open(item: DashboardActivityItem, id: string) {
    void api("/api/notifications/" + encodeURIComponent(item.id) + "/read", { method: "PUT" })
      .then(() => {
        void qc.invalidateQueries({ queryKey: ["notifications"] });
        void qc.invalidateQueries({ queryKey: ["app-dashboard"] });
      })
      .catch(() => {
        /* Navigation doesn't depend on a read receipt. */
      });
    if (item.href) {
      if (!single) select(id);
      navigate(item.href);
    }
  }
  const sections =
    single && groups.length
      ? ["Today", "Earlier"].map((name, index) => {
          const items = groups[0].items.filter((i) => (day.format(new Date(i.at)) === today) === (index === 0));
          return { ...groups[0], name, items, unread: items.filter((i) => i.unread).length };
        })
      : groups;
  function viewAll() {
    const btn = document.getElementById("notif-btn");
    if (btn?.getAttribute("aria-expanded") === "false") btn.click();
  }
  return (
    <Section
      title="Recent activity"
      icon="clock"
      tone="gray"
      className="vrt-dash-activity vrt-hub"
      headingId="dash-activity-heading"
      data-testid="section-activity"
      action={
        <button
          className="vrt-sec-action vrt-sec-action--btn"
          onClick={viewAll}
          data-testid="button-activity-view-all"
        >
          View all
        </button>
      }
    >
      {!groups.length ? (
        <div className="vrt-dash-empty-inline" data-testid="state-activity-empty">
          No recent activity.
        </div>
      ) : (
        <div className="d-activity">
          {sections.map((g) => (
            <section key={single ? g.name : g.communityId}>
              <h3>
                {!single && <PropertyBadge id={g.communityId} name={g.name} />}
                {g.name}
                {g.unread > 0 && <span className="d-pill">{g.unread} new</span>}
              </h3>
              {!g.items.length && <div className="d-feedback">No recent activity.</div>}
              {g.items.slice(0, single ? 10 : 3).map((item) => (
                <button
                  key={item.id}
                  className="d-line"
                  data-testid={"activity-row-" + item.id}
                  onClick={() => open(item, g.communityId)}
                >
                  <span className="d-event">
                    {item.category ? (
                      <CategoryTile row={{ category: item.category }} />
                    ) : (
                      <span className="sh-tile">
                        <Icon name="bell" />
                      </span>
                    )}
                    <Mark kind={item.kind} />
                  </span>
                  <span className="d-copy">
                    <b>{item.title}</b>
                    {item.text}
                    <small>
                      {item.number !== null && `#${item.number} · `}
                      {formatRelativeActivityTime(item.at)}
                    </small>
                  </span>
                  {item.unread && <span className="d-dot" role="img" aria-label="Unread" />}
                </button>
              ))}
            </section>
          ))}
        </div>
      )}
    </Section>
  );
}
