import { useDeferredValue, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api";
import { roleLabel } from "@workspace/roles";
import { useMapConfig } from "../../dashboard/useDashboard";
import type { MeUser } from "../../session";
import { storageGet, storageSet } from "../../storage";
import { CategoryIcon } from "../../synchub/CategoryTile";
import { Icon } from "../../shell/icons";
import type { Data, Scene, Work } from "../data";
import { MapIcon } from "../icons";
import { content, many, type Content } from "./content";
import { pages, paper, type Setup } from "./layout";
import { DEFAULTS, MAPS, order, type views, type Words } from "./maps";
import { Paper } from "./Paper";
import { logos, photo, type Photo } from "./photo";
import { pdf, type Fonts } from "./pdf";
import regular from "./inter-400.ttf?url";
import bold from "./inter-700.ttf?url";
import heavy from "./inter-800.ttf?url";
import "./print.css";

type Saved = { canSave: boolean; maps: Partial<Record<views, Words>> };
const FIRST: Setup = { paper: "letter", tall: false, background: "photo", closeups: 0, checklist: false };
function remembered(key: string): Setup {
  try {
    const s = JSON.parse(storageGet(key) || "{}");
    return {
      paper: s.paper === "big" ? "big" : "letter",
      tall: !!s.tall,
      background: ["photo", "light", "none"].includes(s.background) ? s.background : "photo",
      closeups: [0, 2, 4, 6].includes(s.closeups) ? s.closeups : 0,
      checklist: !!s.checklist,
    };
  } catch {
    return FIRST;
  }
}
const today = () =>
  new Intl.DateTimeFormat("en-US", { timeZone: "America/Denver", month: "short", day: "numeric", year: "numeric" }).format(new Date());
function describe(key: views, c: Content, loaded: boolean) {
  if (key === "work" && !loaded) return "Couldn't load work orders";
  if (key === "work" && c.jobs.length) return many(c.jobs.length, "work order") + " with a list";
  if (c.empty) return key === "work" ? "Nothing open right now" : "Nothing mapped yet";
  if (key === "water") {
    const clocks = c.legend.filter((r) => r.as === "clock" && r.text !== "?").length,
      zones = c.checklist.reduce((n, b) => n + b.rows.length, 0);
    return [clocks && many(clocks, "clock"), zones && many(zones, "zone")].filter(Boolean).join(" and ") || "Irrigation items";
  }
  if (key === "trees") return many(c.marks.length, "tree") + ", colored by kind";
  if (key === "snow") return c.jobs.length ? "Snow areas in clearing order" : "Snow areas and sizes";
  const names = c.legend.slice(0, 3).map((r) => r.name.toLowerCase());
  return (names.length ? names.join(", ") : "Everything mapped").replace(/^./, (s) => s.toUpperCase());
}
let kept: Promise<Fonts> | undefined;
const fonts = () =>
  (kept ??= Promise.all(
    [regular, bold, heavy].map(async (url) => {
      const r = await fetch(url);
      if (!r.ok) throw Error("A font did not load");
      return new Uint8Array(await r.arrayBuffer());
    }),
  ).then(([a, b, c]) => ({ 400: a, 700: b, 800: c }))).catch((e) => {
    kept = undefined;
    throw e;
  });

export function PrintMap({
  id,
  user,
  data,
  scene,
  work,
  view,
  phone,
  close,
}: {
  id: string;
  user: MeUser;
  data: Data;
  scene: Scene;
  work?: Work[];
  view: string;
  phone: boolean;
  close: () => void;
}) {
  const name = data.community.name,
    key = "mp.print." + user.id,
    path = `/api/communities/${encodeURIComponent(id)}/map-print`,
    uid = useId().replace(/\W/g, "");
  const all = useMemo(
    () => Object.fromEntries(order.map((k) => [k, content(k, data, scene, work)])) as Record<views, Content>,
    [data, scene, work],
  );
  const usable = order.filter((k) => !all[k].empty);
  const [chosen, choose] = useState<views>(() => order.find((k) => MAPS[k].view === view) ?? "property");
  const map = usable.includes(chosen) ? chosen : usable[0];
  const [setup, setSetup] = useState(() => remembered(key));
  const set = (part: Partial<Setup>) => {
    const next = { ...setup, ...part };
    setSetup(next);
    storageSet(key, JSON.stringify(next));
  };
  const [real, setReal] = useState(false);

  // The words. Typing shows on the page at once, and is saved for the property a moment later.
  const client = useQueryClient();
  const words = useQuery({
    queryKey: ["map-print", user.id, id],
    queryFn: ({ signal }) => api<Saved>(path, { signal }),
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
  const [typed, type] = useState<Partial<Record<views, Words>>>({}),
    [saving, setSaving] = useState<"" | "saving" | "saved" | "failed">("");
  const text = (k: views): Words => typed[k] ?? words.data?.maps[k] ?? DEFAULTS[k];
  const waiting = useRef<{ map: views; words: Words; timer: number } | undefined>(undefined);
  async function send(k: views, w: Words) {
    setSaving("saving");
    try {
      await api(`${path}/${k}`, { method: "PUT", body: w });
      client.setQueryData<Saved>(["map-print", user.id, id], (s) => s && { ...s, maps: { ...s.maps, [k]: w } });
      setSaving(waiting.current ? "saving" : "saved");
    } catch {
      setSaving("failed");
    }
  }
  function flush() {
    const w = waiting.current;
    if (!w) return;
    clearTimeout(w.timer);
    waiting.current = undefined;
    void send(w.map, w.words);
  }
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => () => flushRef.current(), []);
  function write(part: Partial<Words>) {
    const next = { ...text(map), ...part };
    type({ ...typed, [map]: next });
    if (!words.data?.canSave) return;
    if (waiting.current) clearTimeout(waiting.current.timer);
    setSaving("saving");
    waiting.current = { map, words: next, timer: window.setTimeout(() => flushRef.current(), 900) };
  }

  const shown = map ? text(map) : DEFAULTS.property;
  const drawn = useDeferredValue(
    useMemo(
      () => ({
        property: name,
        content: all[map],
        border: scene.border,
        extent: scene.extent,
        setup,
        words: shown,
        by: [user.displayName || user.username, user.companyName || roleLabel(user.role)].filter(Boolean).join(", "),
        date: today(),
      }),
      [name, all, map, scene, setup, shown, user],
    ),
  );
  const made = useMemo(() => (drawn.content ? pages(drawn) : { pages: [], pictures: [] }), [drawn]);

  // Pictures are drawn one at a time and kept while the window is open.
  const token = useMapConfig(true);
  const album = useRef(new Map<string, Photo>());
  const [, tick] = useState(0),
    [lost, setLost] = useState(false),
    [attempt, retry] = useState(0);
  const needs = made.pictures.filter((p) => !album.current.has(p.key)),
    next = needs[0];
  useEffect(() => {
    if (!next || token.isPending) return;
    const stop = new AbortController();
    setLost(false);
    void (async () => {
      try {
        if (!token.data?.mapboxToken) throw Error("No pictures here");
        const drawn = await photo(token.data.mapboxToken, next, stop.signal);
        if (stop.signal.aborted) return URL.revokeObjectURL(drawn.url);
        album.current.set(next.key, drawn);
        tick((n) => n + 1);
      } catch {
        if (!stop.signal.aborted) setLost(true);
      }
    })();
    return () => stop.abort();
  }, [next?.key, token.data?.mapboxToken, token.isPending, attempt]);
  useEffect(() => {
    let live = true;
    void logos().then(
      (l) => {
        if (!live) return;
        l.forEach((v, k) => album.current.set(k, v));
        tick((n) => n + 1);
      },
      () => {},
    );
    return () => {
      live = false;
      for (const p of album.current.values()) if (p.url.startsWith("blob:")) URL.revokeObjectURL(p.url);
      album.current.clear();
    };
  }, []);
  const urls = new Map([...album.current].map(([k, v]) => [k, v.url]));
  const has = [...urls.keys()].join();
  const steady = useMemo(() => urls, [has]);

  // Download and Print wait for the pictures, so a page never goes out half drawn.
  const [job, setJob] = useState<"pdf" | "print">(),
    [failed, setFailed] = useState(false),
    [done, setDone] = useState(""),
    [sheet, setSheet] = useState(false);
  const ready = !needs.length && drawn.setup === setup && drawn.words === shown && drawn.content === all[map];
  const file = `${name} ${map ? MAPS[map].title : "map"}`.replace(/[^\p{L}\p{N} ._-]/gu, "").replace(/ +/g, " ").trim() + ".pdf";
  useEffect(() => {
    if (!job) return;
    if (lost) {
      setJob(undefined);
      setFailed(true);
      return;
    }
    if (!ready) return;
    let live = true;
    void (async () => {
      try {
        if (job === "print") {
          await document.fonts?.ready;
          if (!live) return;
          flushSync(() => setSheet(true));
          await Promise.all([...document.querySelectorAll<SVGImageElement>(".pm-sheets image")].map((i) => {
            const img = new Image();
            img.src = i.href.baseVal;
            return img.decode().catch(() => {});
          }));
          if (!live) return;
          setJob(undefined);
          window.print();
          return;
        }
        const bytes = await pdf(made.pages, album.current, await fonts(), file.replace(/\.pdf$/, ""));
        if (!live) return;
        const out = new File([bytes as BlobPart], file, { type: "application/pdf" });
        setJob(undefined);
        if (phone && navigator.canShare?.({ files: [out] })) {
          try {
            await navigator.share({ files: [out] });
            return;
          } catch (e) {
            if ((e as Error).name === "AbortError") return;
          }
        }
        const a = document.createElement("a"),
          url = URL.createObjectURL(out);
        a.href = url;
        a.download = file;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        setDone("Saved: " + file);
      } catch {
        if (live) {
          setJob(undefined);
          setFailed(true);
        }
      }
    })();
    return () => {
      live = false;
    };
  }, [job, ready, lost]);
  useEffect(() => {
    if (!sheet) return;
    const end = () => setSheet(false);
    addEventListener("afterprint", end);
    return () => removeEventListener("afterprint", end);
  }, [sheet]);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(""), 6000);
    return () => clearTimeout(t);
  }, [done]);

  // Only this window can be used while it is open.
  const root = useRef<HTMLDivElement>(null),
    closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null,
      others = [...(root.current?.parentElement?.children ?? [])].filter((e) => e !== root.current && !e.hasAttribute("inert"));
    others.forEach((e) => e.setAttribute("inert", ""));
    root.current?.focus();
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopImmediatePropagation();
      closeRef.current();
    };
    document.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("keydown", esc, true);
      others.forEach((e) => e.removeAttribute("inert"));
      before?.focus?.();
    };
  }, []);
  const stage = useRef<HTMLDivElement>(null),
    [room, measure] = useState<[number, number]>([0, 0]);
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const ro = new ResizeObserver(() => measure([el.clientWidth, el.clientHeight]));
    ro.observe(el);
    return () => ro.disconnect();
  }, [phone, map]);

  const [w, h] = paper(setup),
    pt = 96 / 72;
  const fit = phone ? room[0] / (w * pt) : Math.min((room[0] - 56) / (w * pt), (room[1] - 100) / (h * pt));
  const scale = Math.max(0.1, real && !phone ? 1 : fit || 0.5);
  const pick = <T extends keyof Setup>(label: string, k: T, options: [Setup[T], string][]) => (
    <div className="pm-seg" role="group" aria-label={label}>
      {options.map(([v, l]) => (
        <button key={String(v)} type="button" data-testid={`print-${k}-${v}`} aria-pressed={setup[k] === v} onClick={() => set({ [k]: v })}>
          {l}
        </button>
      ))}
    </div>
  );
  const icon = (k: views): ReactNode =>
    k === "property" ? <Icon name="home" size={18} /> : k === "work" ? <Icon name="file" size={18} /> : <CategoryIcon category={MAPS[k].icon} />;
  const preview = (
    <div className="pm-pages" aria-label="Preview">
      {made.pages.map((p, i) => (
        <div key={i} className="pm-page" data-testid={"print-page-" + (i + 1)} style={{ width: p.w * pt * scale, height: p.h * pt * scale }}>
          <Paper page={p} urls={steady} id={uid + "p" + i} />
        </div>
      ))}
    </div>
  );
  const status = lost ? (
    <p className="pm-note" role="alert">
      The satellite picture did not load.{" "}
      <button type="button" className="linkbtn" data-testid="print-retry" onClick={() => retry((n) => n + 1)}>
        Try again
      </button>{" "}
      or choose No photo.
    </p>
  ) : needs.length ? (
    <p className="pm-note" role="status">
      Loading {needs.length === 1 ? "the satellite picture" : `${needs.length} satellite pictures`}…
    </p>
  ) : null;
  const form = map && (
    <>
      <section>
        <h3>Paper</h3>
        {pick("Paper size", "paper", [["letter", "Letter 8.5 × 11"], ["big", "Large 11 × 17"]])}
        <div className="pm-seg" role="group" aria-label="Direction">
          {[false, true].map((v) => (
            <button key={String(v)} type="button" data-testid={"print-tall-" + v} aria-pressed={setup.tall === v} onClick={() => set({ tall: v })}>
              {v ? "Upright" : "Sideways"}
            </button>
          ))}
        </div>
      </section>
      <section>
        <h3>Background</h3>
        {pick("Background", "background", [["photo", "Photo"], ["light", "Light photo"], ["none", "No photo"]])}
        <p>
          {setup.background === "photo"
            ? "Best on a color printer. Outside the property is faded, so it uses less ink."
            : setup.background === "light"
              ? "Colors stand out more and it uses less ink."
              : "Uses the least ink. Good for black and white printers."}
        </p>
      </section>
      <section>
        <h3>Close-up pages</h3>
        {pick("Close-up pages", "closeups", [[0, "None"], [2, "2"], [4, "4"], [6, "6"]])}
        <p>Close-ups split the property into bigger pictures{map === "water" ? ", with every zone number" : ""}.</p>
        {MAPS[map].checklist && all[map].checklist.length > 0 && (
          <label className="pm-check">
            <input type="checkbox" data-testid="print-checklist" checked={setup.checklist} onChange={(e) => set({ checklist: e.target.checked })} />
            <span>
              {MAPS[map].checklist}
              <small>To check off and write on</small>
            </span>
          </label>
        )}
      </section>
      <section>
        <h3>Words on the map</h3>
        <label>
          Important, in an orange box
          <input type="text" data-testid="print-callout" maxLength={120} disabled={words.isPending} placeholder="Leave empty for no box" value={shown.callout} onChange={(e) => write({ callout: e.target.value })} onBlur={flush} />
        </label>
        <label>
          Notes, one per line
          <textarea data-testid="print-notes" rows={shown.notes ? 6 : 3} maxLength={600} disabled={words.isPending} value={shown.notes} onChange={(e) => write({ notes: e.target.value })} onBlur={flush} />
        </label>
        <p role="status" data-testid="print-saved">
          {words.isError ? (
            <>
              Couldn't load the saved words.{" "}
              <button type="button" className="linkbtn" onClick={() => words.refetch()}>
                Try again
              </button>
            </>
          ) : !words.data?.canSave ? (
            words.data && "Your changes are only for this print."
          ) : saving === "failed" ? (
            <>
              Couldn't save.{" "}
              <button type="button" className="linkbtn" data-testid="print-save-again" onClick={() => void send(map, shown)}>
                Try again
              </button>
            </>
          ) : saving === "saving" ? (
            "Saving…"
          ) : saving === "saved" ? (
            "Saved. Everyone on this property prints the same words."
          ) : (
            "Everyone on this property prints the same words."
          )}
        </p>
      </section>
    </>
  );
  const count = made.pages.length;
  return createPortal(
    <>
      <div ref={root} className="pm" role="dialog" aria-modal="true" aria-label="Print map" data-testid="print-window" tabIndex={-1}>
        <header>
          <i aria-hidden="true">
            <MapIcon name="print" size={20} />
          </i>
          <div>
            <b>Print map</b>
            <span>{name}</span>
          </div>
          <button type="button" aria-label="Close" data-testid="print-close" onClick={close}>
            <MapIcon name="close" size={20} />
          </button>
        </header>
        <div className="pm-side">
          <div className="pm-form">
            <section>
              <h3>Which map?</h3>
              <div className="pm-maps">
                {order.map((k) => (
                  <button key={k} type="button" data-testid={"print-map-" + k} disabled={all[k].empty} aria-pressed={map === k} onClick={() => { flush(); setSaving(""); choose(k); }}>
                    <i aria-hidden="true">{icon(k)}</i>
                    <span>
                      <b>{MAPS[k].name}</b>
                      <small>{describe(k, all[k], !!work)}</small>
                    </span>
                  </button>
                ))}
              </div>
            </section>
            {phone ? (
              <>
                <div className="pm-stage" ref={stage}>
                  {preview}
                </div>
                {status}
                {form && (
                  <details>
                    <summary data-testid="print-details">
                      Paper and details
                      <span>
                        {setup.paper === "big" ? "11 × 17" : "Letter"}, {many(count, "page")}
                      </span>
                    </summary>
                    {form}
                  </details>
                )}
              </>
            ) : (
              form
            )}
          </div>
          <footer>
            <button type="button" className="btn btn-primary" data-testid="print-pdf" disabled={!count || !!job} onClick={() => { flush(); if (lost) retry((n) => n + 1); setLost(false); setJob("pdf"); }}>
              {phone ? "Save or share PDF" : "Download PDF"}
            </button>
            <button type="button" className="btn btn-secondary" data-testid="print-now" disabled={!count || !!job} onClick={() => { flush(); if (lost) retry((n) => n + 1); setLost(false); setJob("print"); }}>
              Print
            </button>
          </footer>
        </div>
        {!phone && (
          <div className="pm-stage" ref={stage}>
            {!!count && (
              <div className="pm-bar">
                <div>
                  <span data-testid="print-count">
                    {many(count, "page")}, {setup.paper === "big" ? "11 × 17" : "8.5 × 11"} in
                  </span>
                  <button type="button" aria-pressed={!real} onClick={() => setReal(false)}>
                    Fit
                  </button>
                  <button type="button" data-testid="print-real" aria-pressed={real} onClick={() => setReal(true)}>
                    Real size
                  </button>
                </div>
              </div>
            )}
            {status}
            {count ? preview : <p className="pm-note">Nothing is mapped here yet, so there is nothing to print.</p>}
          </div>
        )}
        {(job || failed) && (
          <div className="pm-busy">
            {failed ? (
              <div role="alert" data-testid="print-failed">
                <b>{lost ? "The map picture did not load" : "The PDF was not made"}</b>
                <p>Check your connection and try again. Your settings are still here.</p>
                <button type="button" className="btn btn-primary" data-testid="print-again" onClick={() => { setFailed(false); setLost(false); retry((n) => n + 1); setJob("pdf"); }}>
                  Try again
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => setFailed(false)}>
                  Close
                </button>
              </div>
            ) : (
              <div role="status" data-testid="print-busy">
                <b>{job === "pdf" ? "Making your PDF" : "Getting the pages ready"}</b>
                <p>{needs.length ? `${made.pictures.length - needs.length} of ${made.pictures.length} pictures loaded` : "Almost done"}</p>
                <div className="pm-line">
                  <i style={{ width: `${made.pictures.length ? ((made.pictures.length - needs.length) / made.pictures.length) * 90 : 90}%` }} />
                </div>
                <button type="button" className="btn btn-secondary" data-testid="print-stop" onClick={() => setJob(undefined)}>
                  Cancel
                </button>
              </div>
            )}
          </div>
        )}
        {done && (
          <div className="pm-done" role="status" data-testid="print-done">
            {done}
          </div>
        )}
      </div>
      {sheet &&
        createPortal(
          <div className="pm-sheets">
            <style>{`@page{size:${w / 72}in ${h / 72}in;margin:0}`}</style>
            {made.pages.map((p, i) => (
              <Paper key={i} page={p} urls={steady} id={uid + "s" + i} />
            ))}
          </div>,
          document.body,
        )}
    </>,
    document.getElementById("app") ?? document.body,
  );
}
