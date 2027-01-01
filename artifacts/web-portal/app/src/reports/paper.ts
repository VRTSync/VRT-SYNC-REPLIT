import { date, money, where } from "../invoices/model";
import { INK, SOFT, short, text, wide, wrap, type Op, type Page } from "../map/print/page";
import { catColor } from "../schedule/model";
import type { counted } from "./inventory";
import { big, key, MONTHS, whole, words, type Water } from "../water/model";
import { dollars, under, type Part, type PropertyReport } from "./model";
import { together } from "./water";
/** Turns a report into printed letter pages. No browser needed, so the same report always gives the same pages. */
const W = 612,
  H = 792,
  M = 43,
  TOP = 104,
  END = H - 62,
  TEAL = "#0f766e";
type Line = { day?: string; color?: string; title: string; sub?: string; end?: string; note?: string; red?: boolean };
type Block = { title: string; right?: string; lines: Line[]; empty?: string; foot?: string; sub?: boolean; draw?: { h: number; ops: (y: number) => Op[] } };
export type About = { property: string; title: string; sub: string; by: string; date: string };
const day = (iso: string) => date(iso, { month: "short", day: "numeric" });

function lay(about: About, counts: [string, string][], blocks: Block[]): Page[] {
  const pages: Op[][] = [[]];
  let y = TOP;
  const add = (...ops: Op[]) => pages.at(-1)!.push(...ops);
  const room = (h: number) => {
    if (y + h <= END) return false;
    pages.push([]);
    y = TOP;
    return true;
  };
  const gap = 9,
    cw = (W - M * 2 - gap * (counts.length - 1)) / counts.length;
  counts.forEach(([value, label], i) => {
    const x = M + i * (cw + gap);
    add({ k: "rect", x, y, w: cw, h: 46, r: 6, fill: "#f1f5f9" }, text(x + 11, y + 23, value, 17, 800), text(x + 11, y + 37, short(label, 8.2, 400, cw - 18), 8.2, 400, SOFT));
  });
  y += 46 + 22;
  const head = (b: Block, more: boolean) => {
    if (b.sub) {
      add(text(M, y + 9, b.title + (more ? ", continued" : ""), 9.2, 700, SOFT));
      y += 16;
      return;
    }
    add({ k: "rect", x: M, y, w: 3, h: 14, r: 1.5, fill: "#25c1ac" }, text(M + 10, y + 11, b.title + (more ? ", continued" : ""), 12.5, 800), ...(b.right ? [text(W - M, y + 11, b.right, 8.6, 400, SOFT, "right")] : []));
    y += 22;
  };
  for (const b of blocks) {
    room((b.sub ? 16 : 22) + (b.draw?.h ?? 30));
    head(b, false);
    if (b.draw) {
      add(...b.draw.ops(y));
      y += b.draw.h;
    }
    for (const l of b.lines) {
      const x = M + 48,
        end = l.end ?? "",
        used = Math.max(end ? wide(end, 9.6, 700) : 0, l.note ? wide(l.note, 8.2, 400) : 0) + 14,
        subs = l.sub ? wrap(l.sub, 8.4, 400, W - M - x - used).slice(0, 2) : [],
        titles = wrap(l.title, 9.8, 700, W - M - x - used).slice(0, 2),
        h = 9 + titles.length * 12 + subs.length * 10.6;
      if (room(h)) head(b, true);
      add({ k: "rect", x: M, y, w: W - M * 2, h: 0.6, fill: "#dbe2ea" });
      if (l.day) add(text(M, y + 14.5, l.day, 8.8, 700, l.red ? "#b91c1c" : INK));
      if (l.color) add({ k: "dot", x: x - 9, y: y + 11, r: 3, fill: l.color });
      titles.forEach((t, i) => add(text(x, y + 14.5 + i * 12, t, 9.8, 700)));
      subs.forEach((t, i) => add(text(x, y + 14.5 + titles.length * 12 - 1 + i * 10.6, t, 8.4, 400, SOFT)));
      if (end) add(text(W - M, y + 14.5, end, 9.6, 700, INK, "right"));
      if (l.note) add(text(W - M, y + (end ? 25.5 : 14.5), l.note, 8.2, 400, l.red ? "#b91c1c" : SOFT, "right"));
      y += h;
    }
    if (!b.lines.length && b.empty) {
      add(text(M + 10, y + 9, b.empty, 9.2, 400, SOFT));
      y += 16;
    }
    if (b.foot) {
      room(14);
      add(text(M, y + 10, b.foot, 8, 400, SOFT));
      y += 14;
    }
    y += b.sub ? 6 : 14;
  }
  return pages.map((ops, i) => ({
    w: W,
    h: H,
    title: `${about.title}, page ${i + 1}`,
    ops: [
      { k: "rect", x: 0, y: 0, w: W, h: H, fill: "#ffffff" },
      text(M, M + 17, short(about.property, 21, 800, W - M * 2 - 110), 21, 800),
      text(M, M + 33, about.title, 11.5, 700, TEAL),
      text(M + wide(about.title, 11.5, 700) + 8, M + 33, about.sub, 11.5, 400, "#334155"),
      text(W - M, M + 17, `Page ${i + 1} of ${pages.length}`, 9, 700, INK, "right"),
      text(W - M, M + 33, "Made " + about.date, 8.4, 400, SOFT, "right"),
      { k: "rect", x: M, y: M + 42, w: W - M * 2, h: 2, fill: INK },
      ...ops,
      { k: "img", key: "vrtsync", x: M, y: H - 45, w: 11.6, h: 14 },
      text(M + 18, H - 39, "VRTSync", 8, 700),
      text(M + 18, H - 30.5, short("Prepared by " + about.by, 7, 400, 300), 7, 400, SOFT),
    ],
  }));
}
/** The year month by month in blue, last year in gray, and the months that stand out. */
function waterBlock(w: Water): Block[] {
  const t = together(w);
  if (!t) return [];
  const PLOT = 74,
    col = (W - M * 2) / 12,
    use = (y: number, m: number) => t.meter.months[key(y, m)]?.gallons ?? 0,
    most = Math.max(1, ...MONTHS.flatMap((_, m) => [use(t.year, m), use(t.year - 1, m)]));
  const said = `${big(t.total)} gallons in ${t.year}` + (t.c.pct === null ? "" : `, ${words(t.c.pct)} the same months of ${t.year - 1}`);
  return [{
    title: "Water",
    right: `Blue is ${t.year}, gray is ${t.year - 1}`,
    draw: {
      h: PLOT + 40,
      ops: (y) => [
        text(M, y + 8, said, 9.8, 700),
        ...MONTHS.flatMap((name, m): Op[] => {
          const x = M + m * col + 7,
            b = (col - 16) / 2,
            bar = (v: number, at: number, fill: string): Op[] => (v ? [{ k: "rect", x: at, y: y + 18 + PLOT - (v / most) * PLOT, w: b, h: Math.max(0.8, (v / most) * PLOT), fill }] : []);
          return [...bar(use(t.year - 1, m), x, "#aebfd2"), ...bar(use(t.year, m), x + b + 1, "#1d74d8"), text(x + b, y + PLOT + 30, name.slice(0, 3), 8, 400, SOFT, "middle")];
        }),
        { k: "rect", x: M, y: y + 18 + PLOT, w: W - M * 2, h: 0.7, fill: "#cbd5e1" },
      ],
    },
    lines: t.look.map((f) => ({
      day: MONTHS[f.m].slice(0, 3),
      color: "#ea580c",
      title: f.meter.name,
      sub: f.pct === null ? "It used none in the same month last year." : `${f.pct}% more than last ${MONTHS[f.m]}`,
      end: `${whole(f.now)} gallons`,
    })),
  }];
}
export function reportPages(r: PropertyReport, show: Set<Part>, about: About, water?: Water): Page[] {
  const decisions = r.open.filter((w) => w.decision),
    open = r.open.filter((w) => !w.decision),
    now = "As of " + day(r.today);
  const work = (w: PropertyReport["open"][number], finished = false): Line => ({
    day: finished && w.finishedOn ? day(w.finishedOn) : "#" + w.number,
    color: catColor(w.category as never),
    title: w.title + (w.safety ? " (Safety)" : ""),
    sub: [finished ? "#" + w.number : "", under(w)].filter(Boolean).join(" · "),
    end: w.priceCents != null ? dollars(w.priceCents) : "",
    note: finished ? "" : w.status,
  });
  const service = (state: string): Line[] =>
    r.services.filter((s) => s.state === state).map((s) => ({ day: day(s.day), color: catColor(s.category as never), title: s.name, sub: s.contractor ?? "", red: s.state === "late", note: { done: "Done", late: "Was due", next: "Due by" }[s.state] }));
  const late = service("late"),
    next = service("next"),
    blocks: Block[] = [];
  if (show.has("decisions") && decisions.length) blocks.push({ title: "Needs a decision", right: now, lines: decisions.map((w) => work(w)) });
  if (show.has("water") && water) blocks.push(...waterBlock(water));
  if (show.has("finished")) blocks.push({ title: "Work finished", lines: r.finished.map((w) => work(w, true)), empty: "No work orders were finished in this time." });
  if (show.has("services")) {
    blocks.push({ title: "Contract services", lines: service("done"), empty: "No contract services were marked done in this time." });
    if (late.length) blocks.push({ sub: true, title: "Late as of today", lines: late });
    if (next.length) blocks.push({ sub: true, title: "Coming up in the next 30 days", lines: next });
  }
  if (show.has("open")) blocks.push({ title: "Still open", right: now, lines: open.map((w) => work(w)), empty: "Nothing else is open." });
  if (show.has("invoices"))
    blocks.push({
      title: "Invoices",
      lines: r.invoices.map((i) => ({ day: day(i.invoiceDate), color: catColor(i.category as never), title: i.title, sub: [i.contractor, where(i)].filter(Boolean).join(" · "), end: i.amount == null ? "" : money(i.amount) })),
      empty: "No invoices were saved in VRTSync in this time.",
      foot: r.invoices.length ? "These are the invoices saved in VRTSync. There may be others that were never added here." : undefined,
    });
  return lay(
    about,
    [
      [String(r.finished.length), "Work orders finished"],
      [String(r.services.filter((s) => s.state === "done").length), "Contract services done"],
      [String(r.open.length), "Open today"],
      [String(decisions.length), "Need a decision"],
    ],
    blocks,
  );
}
export function inventoryPages(c: ReturnType<typeof counted>, about: About): Page[] {
  const n = (v: number) => Math.round(v).toLocaleString("en-US");
  const get = (name: string) => c.groups.flatMap((g) => g.rows).find((r) => r.name === name);
  return lay(
    about,
    [
      [n(get("Lawn")?.sqFt ?? 0), "Lawn, sq ft"],
      [n(get("Beds")?.sqFt ?? 0), "Beds, sq ft"],
      [n(c.trees), "Trees"],
      [n(get("Zones")?.count ?? 0), "Irrigation zones"],
    ],
    c.groups.map((g) => ({ title: g.label, lines: g.rows.map((r) => ({ day: n(r.count), color: r.color, title: r.name, end: r.sqFt ? n(r.sqFt) + " sq ft" : "" })) })),
  );
}
