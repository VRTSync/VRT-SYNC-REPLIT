import { useRef, type ReactNode } from "react";
import { PropertyBadge } from "../ui/PropertyBadge";
import { useFocusTrap } from "../schedule/useFocusTrap";
import { subtitle, type Row } from "./model";
export function State({ error, retry }: { error: boolean; retry: () => void }) {
  return error ? (
    <div role="alert" className="vrt-state-card st-load-error">
      Couldn't load your communities{" "}
      <button
        className="btn btn-secondary"
        data-testid="staff-retry"
        onClick={retry}
      >
        Try again
      </button>
    </div>
  ) : (
    <div
      aria-busy="true"
      data-testid="staff-loading"
      className="vrt-dash-skel-card"
    >
      {[1, 2, 3].map((i) => (
        <div key={i} className="vrt-skel" style={{ height: 60, margin: 12 }} />
      ))}
    </div>
  );
}
export function Place({ row }: { row: Row }) {
  return (
    <span className="st-place">
      <PropertyBadge {...row} />
      <span>
        <b>{row.name}</b>
        <small>{subtitle(row)}</small>
      </span>
    </span>
  );
}
export function Progress({ n }: { n: number }) {
  return (
    <div className="st-progress">
      <b>{n} of 5 steps done</b>
      <progress value={n} max={5} aria-label="Required steps" />
    </div>
  );
}
export function Panel({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  const trap = useFocusTrap(ref, close);
  return (
    <div
      className="sc-overlay usr-overlay"
      data-testid="staff-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <aside
        ref={ref}
        onKeyDown={trap}
        className="usr-drawer"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
      >
        <header className="usr-drawer-band">
          <h2 className="usr-drawer-title">{title}</h2>
          <button
            className="btn btn-secondary"
            data-testid="panel-close"
            aria-label="Close"
            onClick={close}
          >
            ×
          </button>
        </header>
        {children}
      </aside>
    </div>
  );
}
