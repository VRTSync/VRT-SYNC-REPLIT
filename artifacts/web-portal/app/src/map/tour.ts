import { CATEGORY_LABELS } from "@workspace/layer-colors";
import { spot, coords, type Data, type Scene, type Work, type XY } from "./data";
import { treeGroups, names } from "./trees";
import { clipped, nf } from "./geometry";
import { calendar, jobs } from "./year";
const categories = new Map<string, string>(Object.entries(CATEGORY_LABELS));
function publicJob(w: Work) {
  return {
    ...w,
    title: `${categories.get(w.category) || "Work"} #${Number(w.number)}`,
  };
}
export type Slide = {
  view: string;
  title: string;
  text: string;
  point?: XY;
  order?: Work;
  records?: ReturnType<typeof jobs>;
};
export function slides(
  data: Data,
  scene: Scene,
  work?: { open: Work[]; done: Work[]; crewFeaturesOff: boolean },
) {
  const out: Slide[] = [];
  if (!data.can.present || !scene.extent.length) return out;
  const items = data.items.filter((i) => scene.geometry.has(i.id));
  const trees = items.filter((i) => i.subLayerKey === "tree"),
    water = items.filter((i) => i.layerKey === "irrigation");
  const groups = treeGroups(trees, "Kind").rows;
  const totals = new Map<string, number>();
  let beds = 0;
  for (const { geometry, properties: p } of scene.collections.areas) {
    if (!p) continue;
    if (p.t === "landscape_bed") beds++;
    const amount =
      p.area === Number.MAX_SAFE_INTEGER ? clipped(geometry, coords(geometry)[0], Infinity) : p.area;
    totals.set(p.t, (totals.get(p.t) || 0) + amount);
  }
  const lawn = totals.get("bluegrass_area") || 0;
  const count = (n: number, s: string) => (n ? `${nf(n)} ${s}${n === 1 ? "" : "s"}` : "");
  const list = (...parts: string[]) =>
    new Intl.ListFormat("en-US", { style: "long", type: "conjunction" }).format(parts.filter(Boolean));
  const summary = list(
    lawn ? (lawn < 2178 ? `${nf(lawn)} sq ft of lawn` : `${(lawn / 43560).toFixed(1)} acres of lawn`) : "",
    count(trees.length, "tree"),
    count(beds, "landscape bed"),
  );
  out.push({
    view: "Overview",
    title: "This is your property",
    text: (summary || count(items.length, "mapped item") || "Property map") + ".",
  });
  if (water.length) {
    const c = water.filter((i) => i.subLayerKey === "controller").length,
      z = water.filter((i) => i.subLayerKey === "zone").length;
    out.push({
      view: "Irrigation",
      title: "How it's watered",
      text:
        (c && z
          ? `${count(c, "controller")} ${c === 1 ? "runs" : "run"} ${count(z, "zone")}`
          : count(c, "controller") || count(z, "zone") || count(water.length, "irrigation item")) +
        " across the property.",
    });
  }
  if (trees.length >= 5) {
    const top = groups[0],
      t = top.list[0];
    out.push({
      view: "Trees",
      title: "The trees",
      text:
        `${nf(trees.length)} trees.` +
        (names.includes(top.key) ? ` ${top.key} is the most common, with ${nf(top.list.length)}.` : ""),
      point: spot(t) || coords(scene.geometry.get(t.id)!)[0],
    });
  }
  const plow = totals.get("plow"),
    shovel = totals.get("hand_shovel");
  if (plow || shovel)
    out.push({
      view: "Snow",
      title: "Ready for snow",
      text:
        list(plow ? `${nf(plow)} sq ft to plow` : "", shovel ? `${nf(shovel)} sq ft to shovel by hand` : "") +
        ".",
    });
  if (work && !work.crewFeaturesOff) {
    const today = calendar();
    const records = jobs(today.year, work.done.filter((w) => !w.safety).map(publicJob), []).filter(
      (r) => r.month < today.month,
    );
    if (records.length >= 3)
      out.push({
        view: "Work",
        title: "What got done this year",
        text: `${nf(records.length)} jobs finished since January.`,
        records,
      });
    for (const w of work.open
      .filter((w) => !w.safety && w.type === "extra_work" && w.status.key === "price_sent" && spot(w))
      .slice(0, 3)) {
      const order = publicJob(w);
      out.push({
        view: "Work",
        title: "What needs a decision",
        text: order.title,
        point: spot(w),
        order,
      });
    }
  }
  return out;
}
