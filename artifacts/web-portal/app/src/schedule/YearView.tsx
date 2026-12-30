import { useState, type CSSProperties } from "react";
import type { ScheduleContract, ScheduleService } from "./api";
import { assignLanes, catColor, chartPages, chartPos, doneCount, fmt, inChart, isBand, isCounted, monthOf, monthLabel, pageLabel, range } from "./model";

interface Props { contract: ScheduleContract; services: ScheduleService[]; today: string; onOpen: (serviceId: string) => void }

export default function YearView({ contract, services, today, onOpen }: Props) {
  const pages = chartPages(contract.startDate, contract.endDate);
  const [picked, pick] = useState<number | null>(null);
  // Opens on the part of the contract we are in now.
  const now = pages.findIndex((p) => p.includes(monthOf(today)));
  const page = Math.min(picked ?? (now >= 0 ? now : today < contract.startDate ? 0 : pages.length - 1), pages.length - 1);
  const months = pages[page];
  const rows = services.filter((s) => s.kind !== "on_request");
  const showToday = page === now && today >= contract.startDate && today <= contract.endDate;
  const showPhotoTag = contract.canComplete || contract.canEdit;
  return (
    <div className="sc-card sc-year-scroll" data-testid="view-year">
      {pages.length > 1 && (
        <div className="sc-year-pages" role="group" aria-label="Part of the contract">
          {pages.map((p, i) => (
            <button key={p[0]} type="button" className={"sc-page" + (i === page ? " is-on" : "")} aria-pressed={i === page} onClick={() => pick(i)} data-testid={"year-page-" + i}>{pageLabel(p)}</button>
          ))}
        </div>
      )}
      <div className="sc-year" style={{ "--sc-cols": months.length } as CSSProperties}>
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
          const shown = s.windows.filter((w) => (w.state === "done" && w.completion ? inChart(w.completion.completedOn, w.completion.completedOn, months) : inChart(w.startDate, w.endDate, months)));
          const { lanes, laneCount } = assignLanes(shown);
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
              {shown.map((w) => {
                const lane = lanes.get(w.id) ?? 0;
                const laneTop = multi ? `${4 + lane * 26}px` : undefined;
                if (w.state === "done" && w.completion) {
                  const d = w.completion.completedOn;
                  return (
                    <button key={w.id} type="button" className="sc-pin" style={{ left: chartPos(d, months) + "%", ...(laneTop ? { top: laneTop } : {}) }} title={`${s.name}: done ${fmt(d, true)}`}
                      onClick={() => onOpen(s.id)} data-testid={"pin-done-" + w.id}>
                      <span className="sc-pin-dot" aria-hidden="true" /><span className="sc-pin-lbl">{fmt(d)}</span>
                    </button>
                  );
                }
                const L = chartPos(w.startDate, months);
                const width = Math.max(1.5, chartPos(w.endDate, months, true) - L);
                const band = isBand(s);
                const cls = band ? "band" : w.state;
                const label = band ? (s.cadenceText || s.includedText || "In season")
                  : w.state === "open" ? "Open now" : w.state === "overdue" ? "Overdue" : range(w.startDate, w.endDate);
                return (
                  <button key={w.id} type="button" className={"sc-bar sc-bar--" + cls} style={{ left: L + "%", width: width + "%", ...(laneTop ? { top: laneTop } : {}) }}
                    title={`${s.name}: ${range(w.startDate, w.endDate, true)}`} onClick={() => onOpen(s.id)} data-testid={"bar-window-" + w.id}>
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
              <div className={"sc-today" + (chartPos(today, months) > 95 ? " is-last" : "")} style={{ left: chartPos(today, months) + "%" }} data-testid="line-today"><span>Today</span></div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
