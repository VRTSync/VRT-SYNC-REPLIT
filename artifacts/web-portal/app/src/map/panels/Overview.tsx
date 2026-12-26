import { useState, useEffect } from "react";
import { Row } from "../../synchub/Row";
import type { Data, Work } from "../data";
import { ease, motion } from "../motion";
import type { PropertyScheduleCounts } from "../../dashboard/types";
export const editor = (id: string) => "/web/admin/community/" + encodeURIComponent(id) + "/layers";
import { tiles } from "../state";
export function Overview({
  data,
  work,
  crew,
  schedule,
  animate,
  pick,
  only,
  missing,
  unlinkedSnow,
  views,
  switchView,
  services,
}: {
  data: Data;
  work?: Work[];
  crew: boolean;
  schedule?: PropertyScheduleCounts;
  animate: boolean;
  pick: (i: Work) => void;
  only: (ids: string[]) => void;
  missing: boolean;
  unlinkedSnow: number;
  views: string[];
  switchView: (s: string) => void;
  services: number;
}) {
  const [factor, set] = useState(animate ? 0 : 1);
  useEffect(() => {
    if (!animate) {
      set(1);
      return;
    }
    const start = performance.now();
    let frame = 0;
    function tick(t: number) {
      const f = Math.min(1, (t - start) / motion.count);
      set(ease(f));
      if (f < 1) frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [animate]);
  const num = (v: number) => Math.round(v * factor).toLocaleString("en-US");
  return (
    <>
      <div className="mp-grid">
        {tiles(data, unlinkedSnow).map((t) => (
          <button
            data-testid={"tile-" + t.key}
            key={t.key}
            onClick={() =>
              t.key === "irrigation"
                ? switchView("Water")
                : t.key === "trees"
                  ? switchView("Trees")
                  : t.key === "snow"
                    ? switchView("Snow")
                    : only(t.ids)
            }
          >
            <b>{num(t.value)}</b>
            {t.name}
          </button>
        ))}
        {work && (
          <button data-testid="tile-work" onClick={() => switchView("Work")}>
            <b>{num(work.length)}</b>Open work orders{crew ? " for your crew" : ""}
          </button>
        )}
        {views.includes("Services") && (
          <button onClick={() => switchView("Services")} data-testid="tile-services">
            <b>
              {schedule?.countedTotal
                ? `${num(schedule.doneThisYear)} of ${schedule.countedTotal}`
                : num(services)}
            </b>
            Services{schedule?.countedTotal ? " done" : ""}
          </button>
        )}
      </div>
      {missing && data.can.edit && (
        <p>
          This property has no property line yet, so it can't be outlined.{" "}
          <a href={editor(data.community.id)} data-testid="add-outline">
            Add it
          </a>
        </p>
      )}
      <h4>{crew ? "Your work here" : "Open right now"}</h4>
      <div className="vrt-hub d-open">
        {work
          ?.slice()
          .sort((a, b) => Number(b.safety) - Number(a.safety))
          .slice(0, 3)
          .map((w) => (
            <Row
              key={w.id}
              row={{ ...w, unread: 0, updatedAt: w.createdAt, reopened: false }}
              onOpen={() => pick(w)}
            />
          ))}
        {work?.length === 0 && <p>No open work orders right now.</p>}
      </div>
    </>
  );
}
