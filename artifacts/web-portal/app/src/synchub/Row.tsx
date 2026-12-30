import { CategoryTile } from "./CategoryTile";
export { CategoryTile } from "./CategoryTile";
import { filePath, type HubRow } from "./api";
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

export function Waiting({ row }: { row: HubRow }) {
  if (isFinished(row)) return <span className="wo-none">Nobody</span>;
  if (row.needsMe.needs && row.needsMe.todo)
    return (
      <span className="wo wo-you wo-todo">
        <span>
          <b>{row.needsMe.todo}</b>
          <small>
            Waiting on you
            {row.daysWaiting >= 2 && ` · ${row.daysWaiting} days`}
          </small>
        </span>
      </span>
    );
  return (
    <span className={"wo " + waitingClass(row.waitingOn.tone)}>
      <span>{row.waitingOn.label}</span>
      {row.daysWaiting >= 2 && <em>{row.daysWaiting} days</em>}
    </span>
  );
}

export function Row({ row, onOpen }: { row: HubRow; onOpen: (id: string) => void }) {
  const test = (name: string) => `${name}-${row.number}`;
  return (
    <div
      className={"sh-row" + (isMine(row) ? " mine" : "") + (row.unread > 0 ? " unread" : "") + (isFinished(row) ? " dim" : "")}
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
      {row.photoId && (
        <img className="sh-pic" src={filePath(row.photoId)} alt="" loading="lazy" onError={(e) => e.currentTarget.remove()} />
      )}
      <Mini row={row} />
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

/** Phone browser. Bold is what matters, thin is the detail: the job, where it is, then what happens next. */
function Mini({ row }: { row: HubRow }) {
  const mine = isMine(row);
  const late = row.daysLate > 0;
  const done = isFinished(row);
  const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
  const waited = row.daysWaiting >= 2 && !done && days(row.daysWaiting);
  return (
    <div className="sh-mini" data-testid={"mini-" + row.number}>
      <b>{row.title}</b>
      {row.locationText && <i>{row.locationText}</i>}
      <p>
        {row.safety && !done && <em>Safety</em>}
        {row.reopened && <em>Reopened</em>}
        <strong className={mine ? "you" : late ? "late" : ""}>
          {mine ? row.needsMe.todo : late ? days(row.daysLate) + " late" : row.status.label}
        </strong>
        <span>
          {mine
            ? late ? days(row.daysLate) + " late" : waited || "New"
            : done ? activityLabel(row.updatedAt) : row.waitingOn.label + (waited && !late ? ", " + waited : "")}
        </span>
      </p>
    </div>
  );
}
const isMine = (row: HubRow) => !isFinished(row) && row.needsMe.needs && !!row.needsMe.todo;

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
