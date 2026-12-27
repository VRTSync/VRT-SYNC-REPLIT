import { useState, useEffect, type CSSProperties, type ReactNode } from "react";
import { Icon } from "../../shell/icons";
import { CategoryIcon } from "../../synchub/CategoryTile";
import { WorkRow } from "./Rows";
import type { Data, Work } from "../data";
import { ease, motion } from "../motion";
import type { PropertyScheduleCounts } from "../../dashboard/types";
export const editor = (id: string) => "/web/admin/community/" + encodeURIComponent(id) + "/layers";
import { tiles } from "../state";
const look: Record<string, [ReactNode, string]> = {
  bluegrass_area: [<Icon name="leaf" size={17} />, "#2E8B57"],
  landscape_bed: [<Icon name="leaf" size={17} />, "#a5642c"],
  native_area: [<Icon name="leaf" size={17} />, "#8F9779"],
  trees: [<CategoryIcon category="tree" />, "#5f8a35"],
  irrigation: [<CategoryIcon category="irrigation" />, "#1767c2"],
  snow: [<CategoryIcon category="snow" />, "#44536a"],
  work: [<Icon name="file" size={17} />, "#0C1D31"],
  services: [<Icon name="calendar" size={17} />, "#0f766e"],
};
function Tile({ kind }: { kind: string }) {
  const [icon, c] = look[kind];
  return <i style={{ "--c": c } as CSSProperties}>{icon}</i>;
}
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
      <div className="mng">
        {tiles(data, unlinkedSnow).map((t) => (
          <button
            className="mnu"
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
            <Tile kind={t.key} />
            <b>{num(t.value)}</b>
            <small>{t.name}</small>
          </button>
        ))}
        {work && (
          <button className="mnu" data-testid="tile-work" onClick={() => switchView("Work")}>
            <Tile kind="work" />
            <b>{num(work.length)}</b>
            <small>Open work orders{crew ? " for your crew" : ""}</small>
          </button>
        )}
        {views.includes("Services") && (
          <button className="mnu" onClick={() => switchView("Services")} data-testid="tile-services">
            <Tile kind="services" />
            <b>
              {schedule?.countedTotal
                ? `${num(schedule.doneThisYear)} of ${schedule.countedTotal}`
                : num(services)}
            </b>
            <small>Services{schedule?.countedTotal ? " done" : ""}</small>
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
      <h4 className="mfh">{crew ? "Your work here" : "Open right now"}</h4>
      <div>
        {work
          ?.slice()
          .sort((a, b) => Number(b.safety) - Number(a.safety))
          .slice(0, 3)
          .map((w) => (
            <WorkRow key={w.id} work={w} pick={() => pick(w)} />
          ))}
        {work?.length === 0 && <p className="mhint">No open work orders right now.</p>}
      </div>
    </>
  );
}
