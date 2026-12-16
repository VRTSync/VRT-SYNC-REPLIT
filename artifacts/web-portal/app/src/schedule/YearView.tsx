import type { ScheduleContract, ScheduleService } from "./api";
import { assignLanes, catColor, doneCount, fmt, isBand, isCounted, monthOf, pct, pctEnd, yearMonths, monthLabel } from "./model";

interface Props { contract: ScheduleContract; services: ScheduleService[]; today: string; onOpen: (serviceId: string) => void }

export default function YearView({ contract, services, today, onOpen }: Props) {
  const y0 = contract.startDate, y1 = contract.endDate;
  const months = yearMonths(y0);
  const rows = services.filter((s) => s.kind !== "on_request");
  const showToday = today >= y0 && today <= y1;
  const showPhotoTag = contract.canComplete || contract.canEdit;
  return (
    <div className="sc-card sc-year-scroll" data-testid="view-year">
      <div className="sc-year">
        <div className="sc-year-head">
          <div className="sc-year-label" />
          <div className="sc-year-track sc-months">
            {months.map((m, i) => (
              <div key={m} className="sc-month-col">
                <span>{monthLabel(m, true)}</span>
                {(i === 0 || m.endsWith("-01")) && <small>{m.slice(0, 4)}</small>}
              </div>
            ))}
          </div>
        </div>
        {rows.length === 0 && <p className="sc-empty-line">No scheduled services in this category.</p>}
        {rows.map((s) => {
          const { lanes, laneCount } = assignLanes(s.windows);
          const multi = laneCount > 1;
          const trackStyle = multi ? { minHeight: Math.max(48, laneCount * 26 + 8) } : undefined;
          return (
          <div className="sc-year-row" key={s.id} data-testid={"row-year-" + s.id}>
            <button type="button" className="sc-year-label sc-svc-btn" onClick={() => onOpen(s.id)} data-testid={"button-open-service-" + s.id}>
              <span className="sc-dot" style={{ background: catColor(s.category) }} />
              <span className="sc-svc-text">
                <strong>
                  {s.name}
                  {showPhotoTag && s.photoRequired && <span className="sc-tag-photo" data-testid={"tag-photo-required-" + s.id}>Photo required</span>}
                </strong>
                <small>{isCounted(s) ? `${doneCount(s)} of ${s.windows.length} done` : s.includedText ?? ""}</small>
              </span>
            </button>
            <div className={"sc-year-track" + (multi ? " sc-year-track--multi" : "")} style={trackStyle}>
              {months.map((m) => <div key={m} className={"sc-grid-col" + (monthOf(today) === m ? " is-now" : "")} />)}
              {s.windows.map((w) => {
                const lane = lanes.get(w.id) ?? 0;
                const laneTop = multi ? `${4 + lane * 26}px` : undefined;
                if (w.state === "done" && w.completion) {
                  const d = w.completion.completedOn;
                  return (
                    <button key={w.id} type="button" className="sc-pin" style={{ left: pct(d, y0, y1) + "%", ...(laneTop ? { top: laneTop } : {}) }} title={`${s.name}: done ${fmt(d, true)}`}
                      onClick={() => onOpen(s.id)} data-testid={"pin-done-" + w.id}>
                      <span className="sc-pin-dot" aria-hidden="true" /><span className="sc-pin-lbl">{fmt(d)}</span>
                    </button>
                  );
                }
                const L = pct(w.startDate, y0, y1);
                const width = Math.max(1.5, pctEnd(w.endDate, y0, y1) - L);
                const band = isBand(s);
                const cls = band ? "band" : w.state;
                const label = band ? (s.cadenceText || s.includedText || "In season")
                  : w.state === "open" ? "Open now" : w.state === "overdue" ? "Overdue" : `${fmt(w.startDate)} – ${fmt(w.endDate)}`;
                return (
                  <button key={w.id} type="button" className={"sc-bar sc-bar--" + cls} style={{ left: L + "%", width: width + "%", ...(laneTop ? { top: laneTop } : {}) }}
                    title={`${s.name}: ${fmt(w.startDate, true)} – ${fmt(w.endDate, true)}`} onClick={() => onOpen(s.id)} data-testid={"bar-window-" + w.id}>
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>
          );
        })}
        {showToday && (
          <div className="sc-today-wrap" aria-hidden="true">
            <div className="sc-year-label" />
            <div className="sc-year-track sc-today-track">
              <div className="sc-today" style={{ left: pct(today, y0, y1) + "%" }} data-testid="line-today"><span>Today</span></div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
