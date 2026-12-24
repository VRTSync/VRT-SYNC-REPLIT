import type { ReactNode } from "react";
import { Icon } from "../shell/icons";
import type { HubRow } from "./api";
import {
  activityLabel,
  CATEGORY_LABEL,
  isFinished,
  KIND_LABEL,
  statusClass,
  waitingClass,
  type Category,
  type Kind,
} from "./model";

const CATEGORY_ICON: Record<string, ReactNode> = {
  irrigation: <path d="M12 2.7s7 7.1 7 12.3a7 7 0 0 1-14 0C5 9.8 12 2.7 12 2.7z" />,
  tree: <path d="M12 22v-6M8 16h8l-2-4h2l-4-8-4 8h2z" />,
  snow: <path d="M12 2v20M4.9 6.5l14.2 11M19.1 6.5 4.9 17.5M9 4l3 2 3-2M9 20l3-2 3 2" />,
};

export function Waiting({ row }: { row: HubRow }) {
  if (isFinished(row)) return <span className="wo-none">—</span>;
  return (
    <span className={"wo " + waitingClass(row.waitingOn.tone)}>
      <span>{row.waitingOn.label}</span>
    </span>
  );
}

export function Row({ row, onOpen }: { row: HubRow; onOpen: (id: string) => void }) {
  const test = (name: string) => `${name}-${row.number}`;
  return (
    <div
      className={"sh-row" + (row.unread > 0 ? " unread" : "") + (isFinished(row) ? " dim" : "")}
      role="link"
      tabIndex={0}
      onClick={(e) => {
        e.currentTarget.focus();
        onOpen(row.id);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") onOpen(row.id);
      }}
      data-testid={test("row-item")}
    >
      {row.unread > 0 && (
        <span className="sh-dot" role="img" aria-label="Unread" data-testid={test("dot-unread")} />
      )}
      <CategoryTile row={row} />
      <div className="sh-ttl">
        <div className="sh-tline">
          <b>{row.title}</b>
          {row.safety && (
            <span className="tag-ro" data-testid={test("tag-safety")}>
              Safety
            </span>
          )}
          {row.reopened && (
            <span className="tag-ro" data-testid={test("tag-reopened")}>
              Reopened
            </span>
          )}
        </div>
        <Meta row={row} />
        <div className="tabwait">
          <Waiting row={row} />
        </div>
      </div>
      <div className="sh-stat" data-testid={test("cell-status")}>
        <Status row={row} />
      </div>
      <div className="wcol2" data-testid={test("cell-waiting")}>
        <Waiting row={row} />
      </div>
      <div className="sh-when" data-testid={test("cell-activity")}>
        {activityLabel(row.updatedAt)}
      </div>
    </div>
  );
}

export function CategoryTile({ row }: { row: Pick<HubRow,"category"> }) {
  return (
    <span className={"sh-tile cat-" + row.category} aria-hidden="true">
      {row.category === "landscape" ? (
        <Icon name="leaf" size={20} />
      ) : (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {CATEGORY_ICON[row.category]}
        </svg>
      )}
    </span>
  );
}

export function Status({ row }: { row: HubRow }) {
  return (
    <span className={"stp " + statusClass(row.status.tone)}>
      <i />
      <span>
        {row.status.label}
        {row.status.detail && <small>{row.status.detail}</small>}
      </span>
    </span>
  );
}

export function Meta({ row }: { row: HubRow }) {
  return (
    <div className="sh-meta" data-testid={"text-meta-" + row.number}>
      <span className="sh-num">#{row.number}</span>
      <span className={"ty " + (row.type === "extra_work" ? "ty-xw" : "ty-sr")}>
        {KIND_LABEL[row.type as Kind] ?? row.type}
      </span>
      <span>{CATEGORY_LABEL[row.category as Category] ?? row.category}</span>
      {row.locationText && <span className="sh-loc">· {row.locationText}</span>}
      {row.photoCount > 0 && (
        <span>
          · {row.photoCount} {row.photoCount === 1 ? "photo" : "photos"}
        </span>
      )}
    </div>
  );
}
