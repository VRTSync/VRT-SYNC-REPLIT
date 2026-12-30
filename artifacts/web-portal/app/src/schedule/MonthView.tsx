import { useState } from "react";
import type { ScheduleContract, ScheduleService } from "./api";
import { addMonths, catColor, fmt, isBand, isCounted, monthEnd, monthGrid, monthLabel, monthOf, monthStart } from "./model";

interface Props { contract: ScheduleContract; services: ScheduleService[]; today: string; onOpen: (serviceId: string) => void }

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default function MonthView({ contract, services, today, onOpen }: Props) {
  const first = monthOf(contract.startDate), last = monthOf(contract.endDate);
  const [ym, setYm] = useState(() => (today >= contract.startDate && today <= contract.endDate ? monthOf(today) : first));
  const ms = monthStart(ym), me = monthEnd(ym);
  const weeks = monthGrid(ym);
  const counted = services.filter(isCounted);
  const bands = services.filter((s) => isBand(s) && s.windows.some((w) => w.startDate <= me && w.endDate >= ms));
  const earlier = counted.flatMap((s) => s.windows.filter((w) => w.state === "overdue" && w.endDate < ms).map((w) => ({ s, w })));
  const showPhotoTag = contract.canComplete || contract.canEdit;

  return (
    <div className="sc-card sc-month" data-testid="view-month">
      <div className="sc-month-head">
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setYm(addMonths(ym, -1))} disabled={ym <= first} aria-label="Previous month" data-testid="button-month-prev">←</button>
        <h2 data-testid="text-month-label">{monthLabel(ym)}</h2>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setYm(addMonths(ym, 1))} disabled={ym >= last} aria-label="Next month" data-testid="button-month-next">→</button>
      </div>
      {bands.length > 0 && (
        <p className="sc-month-line"><span className="sc-swatch sc-swatch--band" />In season: {bands.map((s, i) => (
          <span key={s.id}>{i > 0 && ", "}<button type="button" className="sc-link" onClick={() => onOpen(s.id)}>{s.name}</button></span>
        ))}</p>
      )}
      {earlier.length > 0 && (
        <p className="sc-month-line">Overdue from earlier: {earlier.map(({ s, w }) => (
          <button key={w.id} type="button" className="sc-chip sc-chip--overdue" onClick={() => onOpen(s.id)} data-testid={"chip-earlier-" + w.id}>
            {s.name}{showPhotoTag && s.photoRequired && <span className="sc-tag-photo">Photo required</span>}
          </button>
        ))}</p>
      )}
      <div className="sc-cal" role="grid" aria-label={monthLabel(ym)}>
        <div className="sc-cal-row sc-cal-dow" role="row">{DOW.map((d) => <div key={d} role="columnheader">{d}</div>)}</div>
        {weeks.map((wk) => {
          const ws = wk[0], we = wk[6];
          const lanes = counted.flatMap((s) => s.windows
            .filter((w) => w.state !== "done" && w.startDate <= we && w.endDate >= ws)
            .map((w) => {
              const a = w.startDate < ws ? ws : w.startDate, b = w.endDate > we ? we : w.endDate;
              return { s, w, c0: wk.indexOf(a) + 1, c1: wk.indexOf(b) + 2 };
            }));
          const done = counted.flatMap((s) => s.windows
            .filter((w) => w.state === "done" && w.completion && wk.includes(w.completion.completedOn))
            .map((w) => ({ s, w, col: wk.indexOf(w.completion!.completedOn) + 1 })));
          return (
            <div className="sc-week" key={ws} role="row">
              <div className="sc-cal-row">
                {wk.map((d) => (
                  <div key={d} role="gridcell" className={"sc-day" + (monthOf(d) !== ym ? " is-out" : "") + (d === today ? " is-today" : "")} data-testid={d === today ? "cell-today" : undefined}>
                    {Number(d.slice(8))}
                  </div>
                ))}
              </div>
              <div className="sc-lanes">
                {lanes.map(({ s, w, c0, c1 }) => (
                  <button key={w.id} type="button" className={"sc-lane sc-bar--" + w.state} style={{ gridColumn: `${c0} / ${c1}`, borderLeftColor: catColor(s.category) }}
                    onClick={() => onOpen(s.id)} title={`${s.name}: ${fmt(w.startDate, true)} to ${fmt(w.endDate, true)}`} data-testid={"lane-" + w.id + "-" + ws}>
                    <span>{s.name}{w.state === "overdue" ? " · overdue" : ""}{showPhotoTag && s.photoRequired && <span className="sc-tag-photo">Photo required</span>}</span>
                  </button>
                ))}
                {done.map(({ s, w, col }) => (
                  <button key={w.id} type="button" className="sc-lane sc-check" style={{ gridColumn: `${col} / ${col + 1}` }}
                    onClick={() => onOpen(s.id)} title={`${s.name}: done ${fmt(w.completion!.completedOn, true)}`} data-testid={"check-done-" + w.id}>
                    <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6.5l2.5 2.5L10 3.5" fill="none" stroke="currentColor" strokeWidth="2" /></svg>
                    <span>{s.name}{showPhotoTag && s.photoRequired && <span className="sc-tag-photo">Photo required</span>}</span>
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
