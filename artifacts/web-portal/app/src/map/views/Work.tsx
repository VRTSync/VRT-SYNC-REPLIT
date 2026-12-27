import { useQuery } from "@tanstack/react-query";
import type { Map as GL } from "maplibre-gl";
import { getItem, filePath } from "../../synchub/api";
import { WorkRow } from "../panels/Rows";
import { MapIcon } from "../icons";
import { CrewFeaturesOff } from "../../synchub/States";
import { CategoryIcon } from "../../synchub/CategoryTile";
import { Pin } from "../Markers";
import { spot, type Item, type Work as Job } from "../data";
import { months, type jobs } from "../year";
type Records = ReturnType<typeof jobs>;
export function YearPins({
  map,
  records,
  month,
  simple,
}: {
  map: GL;
  records: Records;
  month: number;
  simple: boolean;
}) {
  return records.map((r) => {
    const p = r.job && spot(r.job);
    if (!p || r.month > month) return null;
    const active = r.month === month;
    return (
      <Pin key={r.id} map={map} p={p} cls="mv-finished">
        <div className={"mdn cat-" + r.category + (active && !simple ? " pop" : "")}>
          <CategoryIcon category={r.category} />
          {active && <b>{r.name}</b>}
        </div>
      </Pin>
    );
  });
}
export function Slider({
  year,
  month,
  limit,
  playing,
  play,
  seek,
}: {
  year: number;
  month: number;
  limit: number;
  playing: boolean;
  play: () => void;
  seek: (n: number) => void;
}) {
  return (
    <div className="mtime">
      <button data-testid="play-year" aria-label={playing ? "Stop" : "Play the year"} onClick={play}>
        <MapIcon name={playing ? "pause" : "play"} size={16} />
      </button>
      <div>
        <input
          type="range"
          aria-label={"Month in " + year}
          aria-valuetext={months[month] || "Now"}
          min={0}
          max={12}
          value={month}
          data-testid="month"
          onChange={(e) => {
            const v = Number(e.target.value);
            seek(v >= limit ? (v < month ? limit - 1 : 12) : v);
          }}
        />
        <div>
          {[...months, "Now"].map((s, n) => (
            <span
              key={s}
              className={n === month ? "on" : ""}
              style={{ opacity: n < 12 && n >= limit ? 0.3 : 1 }}
            >
              {innerWidth < 600 ? s[0] : s}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
export function Work({
  open,
  noSpot,
  off,
  company,
  pick,
  records,
  month,
  year,
  changeYear,
  years,
}: {
  open: Job[];
  noSpot: number;
  off: boolean;
  company: string;
  pick: (i: Job) => void;
  records: Records;
  month: number;
  year: number;
  changeYear: (y: number) => void;
  years: number[];
}) {
  if (off) return <CrewFeaturesOff company={company} />;
  const done = records.filter((r) => r.month <= month).length;
  return (
    <>
      {years.length > 1 && (
        <div className="mseg">
          {years.map((y) => (
            <button key={y} data-testid={"year-" + y} aria-pressed={year === y} onClick={() => changeYear(y)}>
              {y}
            </button>
          ))}
        </div>
      )}
      {month === 12 ? (
        <>
          <h4 className="mfh">Open now ({open.length})</h4>
          <div>
            {[...open]
              .sort((a, b) => Number(b.safety) - Number(a.safety))
              .map((w) => (
                <WorkRow key={w.id} work={w} pick={() => pick(w)} />
              ))}
          </div>
          {!open.length && <p className="mhint">No open work orders right now.</p>}
          {noSpot > 0 && (
            <a data-testid="unlocated" href="/app/synchub?filter=open">
              {noSpot} with no spot marked
            </a>
          )}
        </>
      ) : (
        <>
          <h4 className="mfh">
            {months[month]} {year}
          </h4>
          {records
            .filter((r) => r.month === month)
            .map((r) =>
              r.job ? (
                <button
                  className="mv-row"
                  key={r.id}
                  data-testid={"finished-" + r.id}
                  onClick={() => pick(r.job!)}
                >
                  <CategoryIcon category={r.category} />
                  {r.name}
                </button>
              ) : (
                <p key={r.id}>{r.name}</p>
              ),
            )}
          {!records.some((r) => r.month === month) && <p className="mhint">Nothing finished this month.</p>}
          <p className="mhint">
            {done} {done === 1 ? "job" : "jobs"} done so far this year
          </p>
        </>
      )}
    </>
  );
}
export function WorkCard({ job, items, pick }: { job: Job; items: Item[]; pick: (i: Item) => void }) {
  const q = useQuery({
    queryKey: ["map-photos", job.id],
    queryFn: ({ signal }) => getItem(job.id, signal),
    enabled: job.photoCount > 0,
    select: (item) => item.photos.slice(0, 3),
  });
  const linked = items.find((i) => i.id === job.assetId);
  return (
    <>
      <p>Waiting on: {job.waitingOn.label}</p>
      {job.locationText && <p>Where: {job.locationText}</p>}
      {job.plannedDate && <p>Planned: {job.plannedDate}</p>}
      {q.data?.map((p) => (
        <img key={p.fileId} width="84" alt="Work order photo" src={filePath(p.fileId)} />
      ))}
      {q.isError && <p>Could not load photos.</p>}
      {linked ? (
        <button className="mv-row" data-testid="linked-item" onClick={() => pick(linked)}>
          {linked.name}
        </button>
      ) : (
        job.assetName && <p>{job.assetName}</p>
      )}
      <a
        className="mv-action"
        data-testid="open-work"
        href={"/app/synchub/items/" + encodeURIComponent(job.id)}
      >
        Open work order
      </a>
    </>
  );
}
