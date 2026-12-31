import { useState, type CSSProperties } from "react";
import { Icon } from "../shell/icons";
import { change, key, month, MONTHS, say, scale, tick, words, years, type Count, type Flag, type Meter } from "./model";

/** A month in gallons or dollars. A month with a cost missing has no dollars to show. */
const amount = (meters: Meter[], k: string, by: Count) => {
  const u = month(meters, k);
  return u && u[by] !== null ? { n: u[by] as number, full: u.full } : undefined;
};
const unit = (by: Count) => (by === "cost" ? "" : " gallons");
/** The year month by month, with last year behind it. */
export function MonthGraph({ meters, year, by, flagged, picked, pick }: { meters: Meter[]; year: number; by: Count; flagged: Flag[]; picked: number | null; pick: (m: number | null) => void }) {
  const [over, hover] = useState<number | null>(null);
  const rows = MONTHS.map((name, m) => ({ name, m, now: amount(meters, key(year, m), by), before: amount(meters, key(year - 1, m), by), odd: flagged.some((f) => f.m === m && f.year === year) }));
  const one = meters.length === 1;
  const { top, lines } = scale(Math.max(...rows.flatMap((r) => [r.now?.n ?? 0, r.before?.n ?? 0])));
  const on = over ?? picked;
  const r = on === null ? null : rows[on];
  return (
    <div className="wt-graph" data-testid="water-graph" onMouseLeave={() => hover(null)}>
      <Lines lines={lines} top={top} by={by} />
      <div className="wt-area">
      <div className="wt-plot" role="group" aria-label={`Water used each month, ${year} and ${year - 1}`}>
        {rows.map((r) => {
          const said = `${r.name}: ${r.now ? say(r.now.n, by) + unit(by) + (r.now.full ? "" : " so far") : "no bill yet"} in ${year}, ${r.before ? say(r.before.n, by) + unit(by) : "no bill"} in ${year - 1}${r.odd ? ". Unusual" : ""}`;
          return (
            <button key={r.m} type="button" className={"wt-col" + (on === r.m ? " on" : "")} aria-label={said} aria-pressed={picked === r.m} style={{ "--i": r.m } as CSSProperties}
              onMouseEnter={() => hover(r.m)} onFocus={() => hover(r.m)} onBlur={() => hover(null)} onClick={() => pick(picked === r.m ? null : r.m)} data-testid={"water-month-" + (r.m + 1)}>
              <span className="wt-bars">
                <i className="was" style={{ height: ((r.before?.n ?? 0) / top) * 100 + "%" }} />
                <i className={"now" + (r.odd && one ? " odd" : "") + (r.now && !r.now.full ? " part" : "")} style={{ height: ((r.now?.n ?? 0) / top) * 100 + "%" }}>
                  {r.odd && <em><Icon name="alert" size={15} /></em>}
                </i>
              </span>
              <span className="wt-x"><b>{r.name.slice(0, 3)}</b></span>
            </button>
          );
        })}
      </div>
        {r && (
          <div className={"wt-tip" + (r.m > 7 ? " left" : "")} style={{ "--at": r.m } as CSSProperties} data-testid="water-tip">
            <b>{r.name}</b>
            <dl>
              <div><dt><i className={r.odd && one ? "odd" : "now"} />{year}</dt><dd>{r.now ? say(r.now.n, by) : "No bill yet"}</dd></div>
              <div><dt><i className="was" />{year - 1}</dt><dd>{r.before ? say(r.before.n, by) : "No bill"}</dd></div>
            </dl>
            {r.now && !r.now.full && <p>Only part of this month has been billed.</p>}
            {r.now?.full && r.before?.full && change(r.now.n, r.before.n) !== null && <p>{sentence(words(change(r.now.n, r.before.n)!))} last {r.name}</p>}
            {meters.length > 1 && r.now && (
              <ul>{meters.map((m) => <li key={m.id} className={flagged.some((f) => f.m === r.m && f.meter.id === m.id) ? "odd" : ""}><span>{m.name}</span><b>{amount([m], key(year, r.m), by) ? say(amount([m], key(year, r.m), by)!.n, by) : m.months[key(year, r.m)] ? "No cost" : "No bill"}</b></li>)}</ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
export const sentence = (s: string) => s[0].toUpperCase() + s.slice(1);
const Lines = ({ lines, top, by }: { lines: number[]; top: number; by: Count }) => (
  <div className="wt-lines" aria-hidden="true">{lines.map((n) => <span key={n} style={{ bottom: (n / top) * 100 + "%" }}><small>{by === "cost" ? "$" : ""}{tick(n)}</small></span>)}</div>
);

/** Every year on file. The darker part of each is the same months the latest year has so far, so the years can be compared. */
export function YearGraph({ meters, by }: { meters: Meter[]; by: Count }) {
  const list = years(meters).reverse(),
    latest = list.at(-1)!;
  const billed = MONTHS.map((_, m) => m).filter((m) => amount(meters, key(latest, m), by)?.full);
  const rows = list.map((y) => {
    const all = MONTHS.map((_, m) => amount(meters, key(y, m), by)?.n ?? 0);
    const same = billed.reduce((n, m) => n + all[m], 0);
    return { y, same, rest: all.reduce((a, b) => a + b, 0) - same };
  });
  const { top, lines } = scale(Math.max(...rows.map((r) => r.same + r.rest)));
  const through = billed.length && billed.length < 12 ? `January to ${MONTHS[billed.at(-1)!]}` : "";
  return (
    <div className="wt-graph is-years" data-testid="water-years">
      <Lines lines={lines} top={top} by={by} />
      <div className="wt-plot">
        {rows.map((r, i) => {
          const pct = i ? change(r.same, rows[i - 1].same) : null;
          return (
            <div key={r.y} className="wt-col" style={{ "--i": i * 2 } as CSSProperties}>
              <span className="wt-bars">
                <span className="wt-stack" style={{ height: ((r.same + r.rest) / top) * 100 + "%" }}>
                  <strong title={say(r.same, by) + unit(by)}>{r.same >= 1e6 ? (by === "cost" ? "$" : "") + (r.same / 1e6).toFixed(2) + "M" : say(r.same, by)}{pct !== null && <small>{pct > 0 ? "+" : ""}{pct}%</small>}</strong>
                  {r.rest > 0 && <i className="rest" style={{ flex: r.rest }} />}
                  <i className={r.y === latest ? "now" : "was"} style={{ flex: r.same }} />
                </span>
              </span>
              <span className="wt-x"><b>{r.y}</b></span>
            </div>
          );
        })}
      </div>
      {through && <p className="wt-foot">The numbers count {through} in every year, so each year is a fair comparison. The pale part is the rest of that year.</p>}
    </div>
  );
}
/** Twelve small pairs of bars for one meter. */
export function Mini({ meter, year, by }: { meter: Meter; year: number; by: Count }) {
  const v = (y: number, m: number) => meter.months[key(y, m)]?.[by] ?? 0;
  const max = Math.max(1, ...MONTHS.flatMap((_, m) => [v(year, m), v(year - 1, m)]));
  return (
    <span className="wt-mini" aria-hidden="true">
      {MONTHS.map((_, m) => <span key={m}><i className="was" style={{ height: (v(year - 1, m) / max) * 100 + "%" }} /><i className="now" style={{ height: (v(year, m) / max) * 100 + "%" }} /></span>)}
    </span>
  );
}
