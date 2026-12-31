import { useEffect, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useSearch } from "wouter";
import { api, errorMessage } from "../api";
import { useCommunity } from "../community";
import { useMe } from "../session";
import { date } from "../invoices/model";
import { Icon } from "../shell/icons";
import { PageBand } from "../ui/PageBand";
import { PropertyPicker } from "../ui/PropertyPicker";
import { Section } from "../ui/Section";
import { AddBills } from "../water/AddBills";
import { Mini, MonthGraph, sentence, YearGraph } from "../water/Graph";
import { big, change, compare, flags, key, money, month, MONTHS, price, say, settled, whole, words, years, type Count, type Flag, type Meter, type Water } from "../water/model";
import type { WaterStart } from "../water/start";
import { useWater } from "../water/useWater";
import "../styles/invoices.css";
import "../styles/water.css";

export default function WaterPage() {
  const me = useMe().data?.user;
  const { ready, activeId, active, communities, error, retry, setActive } = useCommunity();
  const wanted = new URLSearchParams(useSearch()).get("community");
  const [, navigate] = useLocation();
  useEffect(() => {
    if (!ready || !wanted) return;
    if (communities.some((c) => c.id === wanted)) setActive(wanted);
    navigate("/water", { replace: true });
  }, [ready, wanted]);
  if (!me) return null;
  if (me.role === "contractor")
    return <Section title="Water" icon="lock" tone="navy"><p className="usr-muted-p">Water is not part of your account.</p></Section>;
  if (!ready || wanted)
    return error ? (
      <Section title="Water" icon="alert" tone="red">
        <p className="usr-muted-p">{errorMessage(error, "Your properties could not load.")}</p>
        <button type="button" className="btn btn-primary btn-sm usr-mt-sm" onClick={retry}>Try again</button>
      </Section>
    ) : null;
  if (!activeId || !active) return <PropertyPicker pageTitle="Water" icon="water" />;
  return <Property key={activeId} id={activeId} name={active.name} />;
}

function Property({ id, name }: { id: string; name: string }) {
  const q = useWater(id),
    w = q.data;
  const [adding, add] = useState(false);
  const [said, say] = useState("");
  return (
    <div className="usr-page vrt-hub inv-page wt-page" data-testid="page-water">
      <PageBand icon="water" kicker={name} title="Water" sub="How much water the property uses, compared with last year"
        actions={w?.can.edit && <button type="button" className="btn btn-primary" onClick={() => add(true)} data-testid="water-open-add"><Icon name="plus" size={16} />Add water bills</button>} />
      {q.isError ? (
        <Section title="Water" icon="alert" tone="red">
          <p className="usr-muted-p">{errorMessage(q.error, "The water numbers could not load.")}</p>
          <button type="button" className="btn btn-primary btn-sm usr-mt-sm" onClick={() => void q.refetch()} data-testid="water-retry">Try again</button>
        </Section>
      ) : !w ? (
        <div className="wt-card wt-loading" aria-busy="true" aria-label="Loading the water numbers"><i /><i /><i /></div>
      ) : !years(w.meters).length ? (
        <div className="wt-card">
          <div className="usr-empty" data-testid="water-empty">
            <span className="wt-drop"><Icon name="water" size={26} /></span>
            <div className="usr-empty-title">{w.can.edit ? "No water bills yet" : "The water numbers are on their way"}</div>
            <div className="usr-empty-sub">{w.can.edit ? "Add this year and last year, and the graph draws itself." : "VRTSync adds the water bills for you. The graph shows up here when they're in."}</div>
          </div>
        </div>
      ) : (
        <Numbers w={w} id={id} />
      )}
      {adding && w && <AddBills id={id} name={name} w={w} close={() => add(false)} saved={(n) => { add(false); say(n === 1 ? "The bill is saved" : `${n} bills are saved`); setTimeout(() => say(""), 3500); }} />}
      {said && <div className="aw-toast" role="status">{said}</div>}
    </div>
  );
}

const cents = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

function Numbers({ w, id }: { w: Water; id: string }) {
  const list = years(w.meters);
  const [year, setYear] = useState(list[0]);
  const [meter, setMeter] = useState("");
  const [view, setView] = useState<"months" | "years">("months");
  const [want, count] = useState<Count>("gallons");
  const [picked, pick] = useState<number | null>(null);
  const [table, open] = useState(false);
  const shown = useMemo(() => w.meters.filter((m) => !meter || m.id === meter), [w, meter]);
  // Dollars show only when there are some, and only to people who see costs.
  const priced = w.can.cost && w.meters.some((m) => Object.values(m.months).some((u) => u.cost !== null)),
    by: Count = priced ? want : "gallons";
  const c = compare(shown, year, by),
    odd = flags(w, year),
    mine = odd.filter((f) => !meter || f.meter.id === meter),
    here = mine.filter((f) => !settled(f));
  const total = MONTHS.reduce((n, _, m) => n + (month(shown, key(year, m))?.gallons ?? 0), 0);
  const spent = MONTHS.map((_, m) => month(shown, key(year, m))).filter((u) => u !== undefined),
    cost = priced && spent.length && spent.every((u) => u.cost !== null) ? spent.reduce((n, u) => n + u.cost!, 0) : null;
  const rate = by === "cost" ? price(shown, year) : null;
  const span = c.months ? (c.months === 12 ? "all year" : c.last + 1 === c.months ? `through ${MONTHS[c.last]}` : `the ${c.months} months both years have`) : "";
  const soFar = year === Number(w.today.slice(0, 4)) ? " so far" : "";
  const look = (f: Flag) => {
    setView("months");
    setMeter(f.meter.id);
    pick(f.m);
    document.querySelector(".wt-card")?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  return (
    <>
      <div className="wt-card" data-testid="water-card">
        <div className="wt-tools">
          <div className="wt-seg" role="group" aria-label="Graph">
            <button type="button" aria-pressed={view === "months"} onClick={() => setView("months")} data-testid="view-months">Month by month</button>
            <button type="button" aria-pressed={view === "years"} onClick={() => setView("years")} data-testid="view-years">Year by year</button>
          </div>
          {priced && (
            <div className="wt-seg is-small" role="group" aria-label="Count in">
              <button type="button" aria-pressed={by === "gallons"} onClick={() => count("gallons")} data-testid="by-gallons">Gallons</button>
              <button type="button" aria-pressed={by === "cost"} onClick={() => count("cost")} data-testid="by-dollars">Dollars</button>
            </div>
          )}
          {view === "months" && list.length > 1 && (
            <select className="usr-select" value={year} onChange={(e) => { setYear(Number(e.target.value)); pick(null); }} aria-label="Year" data-testid="water-year">
              {list.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          )}
          {w.meters.length > 1 && (
            <select className="usr-select wt-meter" value={meter} onChange={(e) => { setMeter(e.target.value); pick(null); }} aria-label="Meter" data-testid="water-meter">
              <option value="">Whole property</option>
              {w.meters.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          )}
        </div>
        {view === "months" && (
          <div className="wt-head">
            <p className="wt-total" data-testid="water-total">
              {by === "cost" ? (cost === null ? <><b>{money(spent.reduce((n, u) => n + (u.cost ?? 0), 0))}</b> in {year}, with some costs missing</> : <><b>{money(cost)}</b> in {year}{soFar}</>)
                : <><b>{big(total)}</b> gallons in {year}{soFar}{cost !== null && `, ${money(cost)}`}</>}
            </p>
            {c.pct !== null ? (
              <p className={"wt-vs" + (c.pct > 5 ? " up" : c.pct < -5 ? " down" : "")} data-testid="water-vs">
                <b>{c.pct === 0 ? "The same" : `${Math.abs(c.pct)}% ${c.pct > 0 ? "more" : "less"}`}</b> than {year - 1}, {span}
                {rate && <span className="wt-rate" data-testid="water-rate">1,000 gallons cost {cents(rate.now)}{cents(rate.now) === cents(rate.before) ? `, the same as ${year - 1}` : `, ${rate.now > rate.before ? "up" : "down"} from ${cents(rate.before)}`}</span>}
              </p>
            ) : (
              <p className="wt-vs">No {year - 1} {by === "cost" ? "costs" : "bills"} to compare with yet</p>
            )}
            <div className="wt-key" aria-hidden="true"><span><i className="now" />{year}</span><span><i className="was" />{year - 1}</span>{here.length > 0 && <span><em><Icon name="alert" size={14} /></em>Unusual</span>}</div>
          </div>
        )}
        {view === "months" ? <MonthGraph key={meter + year + by} meters={shown} year={year} by={by} flagged={here} picked={picked} pick={pick} /> : <YearGraph key={meter + by} meters={shown} by={by} />}
        <div className="wt-under">
          <button type="button" aria-expanded={table} onClick={() => open(!table)} data-testid="water-table-toggle">{table ? "Hide the numbers" : "See the numbers"}</button>
          <span>In {by === "cost" ? "dollars" : "gallons"}. Each bill is spread over the days it covers.</span>
        </div>
        {table && <Table meters={shown} list={list} by={by} />}
      </div>

      {mine.length > 0 && (
        <Section title="Worth a look" icon="alert" tone={here.length ? "amber" : "gray"} count={here.length} flush data-testid="water-flags">
          {mine.map((f) => <Look key={f.meter.id + f.month} f={f} w={w} id={id} look={() => look(f)} />)}
          <p className="inv-foothint">A month is listed when a meter used at least 20% more than the same month last year. A hot, dry month can do that. So can a leak or a stuck valve.</p>
        </Section>
      )}

      {w.meters.length > 1 && (
        <Section title="By meter" icon="water" tone="teal" flush data-testid="water-meters">
          {w.meters.map((m) => <Line key={m.id} m={m} year={year} by={by} edit={w.can.edit} id={id} on={meter === m.id} show={() => { setMeter(meter === m.id ? "" : m.id); pick(null); setView("months"); }} />)}
        </Section>
      )}
      {w.can.edit && <Bills w={w} id={id} meters={shown} />}
    </>
  );
}

function Line({ m, year, by, edit, id, on, show }: { m: Meter; year: number; by: Count; edit: boolean; id: string; on: boolean; show: () => void }) {
  const client = useQueryClient();
  const [name, set] = useState<string | null>(null);
  const v = compare([m], year, by);
  const save = useMutation({
    mutationFn: () => api("/api/app/water/meters/" + encodeURIComponent(m.id), { method: "PATCH", body: { name: name!.trim() } }),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: ["water", id] }); set(null); },
  });
  return (
    <div className={"wt-lined" + (edit && name === null ? " can" : "")}>
      <button type="button" className={"wt-line" + (on ? " on" : "")} aria-pressed={on} onClick={show} data-testid={"water-meter-" + m.id}>
        <span className="wt-name"><b>{m.name}</b><small>Meter {m.number}</small></span>
        <Mini meter={m} year={year} by={by} />
        <span className="wt-sum"><b>{say(MONTHS.reduce((n, _, i) => n + (m.months[key(year, i)]?.[by] ?? 0), 0), by)}</b><small className={v.pct !== null && v.pct >= 20 ? "up" : ""}>{v.pct === null ? "Nothing to compare" : v.pct === 0 ? "Same as " + (year - 1) : `${Math.abs(v.pct)}% ${v.pct > 0 ? "more" : "less"}`}</small></span>
      </button>
      {edit && name === null && <button type="button" className="wt-text wt-rename" onClick={() => set(m.name)} data-testid="water-rename">Rename</button>}
      {name !== null && (
        <form className="wt-write" onSubmit={(e) => { e.preventDefault(); if (name.trim()) save.mutate(); }}>
          <input className="usr-input" autoFocus maxLength={60} value={name} onChange={(e) => set(e.target.value)} aria-label="Meter name" />
          <button type="submit" className="btn btn-primary btn-sm" disabled={!name.trim() || save.isPending}>Save</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => set(null)}>Cancel</button>
          {save.isError && <p className="inv-bad" role="alert">{errorMessage(save.error, "The name could not be saved.")}</p>}
        </form>
      )}
    </div>
  );
}

/** What the new work order starts with. */
const start = (f: Flag, property: string): WaterStart => ({
  property, meterId: f.meter.id, month: f.month,
  title: `Check the ${f.meter.name} water meter`.slice(0, 120),
  where: `${f.meter.name}, water meter ${f.meter.number}`,
  description: `Meter ${f.meter.number} (${f.meter.name}) used ${whole(f.now)} gallons in ${MONTHS[f.m]} ${f.year}. In ${MONTHS[f.m]} ${f.year - 1} it used ${whole(f.before)}. Please check for a leak, a broken head or a valve that stays open.`,
});

function Look({ f, w, id, look }: { f: Flag; w: Water; id: string; look: () => void }) {
  const client = useQueryClient();
  const [writing, write] = useState(false);
  const [text, set] = useState("");
  const save = useMutation({
    mutationFn: (text: string | null) => api("/api/app/water/notes", { method: "PUT", body: { communityId: id, meterId: f.meter.id, month: f.month, text } }),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: ["water", id] }); write(false); },
  });
  const work = f.note?.work,
    done = settled(f);
  return (
    <div className={"wt-look" + (done ? " done" : "")} data-testid="water-look">
      <span className="wt-look-ico"><Icon name={done ? "tick" : "alert"} size={18} /></span>
      <div className="wt-look-main">
        <b>{f.meter.name}, {MONTHS[f.m]}</b>
        <p>{f.pct === null ? `${whole(f.now)} gallons. It used none last ${MONTHS[f.m]}.` : `${sentence(words(f.pct))} last ${MONTHS[f.m]}. That's ${whole(f.now - f.before)} extra gallons${f.extra !== null && f.extra >= 1 ? `, about ${money(f.extra)}` : ""}.`}</p>
        {f.note?.text && <p className="wt-why">{f.note.text}</p>}
        {work && (work.id ? <Link href={"/synchub/items/" + work.id}>Work order #{work.number} is {work.open ? "open" : "finished"}</Link> : <p className="wt-why">{work.open ? "Someone is already looking into it." : "It was checked."}</p>)}
        {writing && (
          <form className="wt-write" onSubmit={(e) => { e.preventDefault(); if (text.trim()) save.mutate(text.trim()); }}>
            <input className="usr-input" autoFocus maxLength={200} value={text} onChange={(e) => set(e.target.value)} aria-label="What explains it" placeholder="What explains it? Everyone here can read this." data-testid="water-why" />
            <button type="submit" className="btn btn-primary btn-sm" disabled={!text.trim() || save.isPending}>Save</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => write(false)}>Cancel</button>
            {save.isError && <p className="inv-bad" role="alert">{errorMessage(save.error, "The note could not be saved.")}</p>}
          </form>
        )}
      </div>
      <div className="wt-look-do">
        <button type="button" className="btn btn-secondary btn-sm" onClick={look} data-testid="water-see">See it on the graph</button>
        {w.can.work && !work && !done && <Link className="btn btn-primary btn-sm" href="/synchub?new=service_request" state={{ water: start(f, id) }} data-testid="water-work">Have it checked</Link>}
        {w.can.edit && !writing && (f.note?.text
          ? <button type="button" className="wt-text" onClick={() => save.mutate(null)}>Remove the note</button>
          : !done && <button type="button" className="wt-text" onClick={() => write(true)} data-testid="water-explain">Explain it</button>)}
      </div>
    </div>
  );
}

function Table({ meters, list, by }: { meters: Meter[]; list: number[]; by: Count }) {
  return (
    <div className="wt-table" tabIndex={0} role="region" aria-label={by === "cost" ? "Dollars by month" : "Gallons by month"}>
      <table data-testid="water-table">
        <thead><tr><th scope="col">Month</th>{list.map((y) => <th key={y} scope="col">{y}</th>)}<th scope="col">Change</th></tr></thead>
        <tbody>
          {MONTHS.map((name, m) => {
            const v = list.map((y) => month(meters, key(y, m))),
              a = v[0]?.full ? v[0][by] : null,
              b = v[1]?.full ? v[1][by] : null,
              pct = a !== null && b !== null ? change(a, b) : null;
            return <tr key={name}><th scope="row">{name}</th>{v.map((u, i) => <td key={i}>{u && u[by] !== null ? say(u[by], by) + (u.full ? "" : " so far") : ""}</td>)}<td>{pct === null ? "" : (pct > 0 ? "+" : "") + pct + "%"}</td></tr>;
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Staff only: what was entered, so a wrong bill can come out. */
function Bills({ w, id, meters }: { w: Water; id: string; meters: Meter[] }) {
  const client = useQueryClient();
  const [all, more] = useState(false);
  const [asking, ask] = useState("");
  const remove = useMutation({
    mutationFn: (bill: string) => api("/api/app/water/bills/" + encodeURIComponent(bill), { method: "DELETE" }),
    onSuccess: async () => { ask(""); await client.invalidateQueries({ queryKey: ["water", id] }); },
  });
  const list = w.bills.filter((b) => meters.some((m) => m.id === b.meterId)).sort((a, b) => b.to.localeCompare(a.to));
  const day = (iso: string) => date(iso, { month: "short", day: "numeric", year: "numeric" });
  return (
    <Section title="Bills entered" icon="file" tone="navy" count={list.length} flush data-testid="water-bills" action={<span className="wt-staff">Only VRTSync Staff see this</span>}>
      {list.slice(0, all ? undefined : 5).map((b) => (
        <div key={b.id} className="wt-bill" data-testid="water-bill">
          <span><b>{w.meters.find((m) => m.id === b.meterId)?.name}</b><small>{day(b.from)} to {day(b.to)} · {b.source}</small></span>
          <span>{whole(b.gallons)} gallons{b.cost !== null && ", " + b.cost.toLocaleString("en-US", { style: "currency", currency: "USD" })}</span>
          {asking === b.id ? (
            <span className="wt-ask"><button type="button" className="btn btn-danger btn-sm" disabled={remove.isPending} onClick={() => remove.mutate(b.id)}>Delete it</button><button type="button" className="btn btn-secondary btn-sm" onClick={() => ask("")}>Keep it</button></span>
          ) : (
            <button type="button" className="wt-x-btn" aria-label="Delete this bill" onClick={() => ask(b.id)}><Icon name="close" size={16} /></button>
          )}
        </div>
      ))}
      {remove.isError && <p className="inv-bad" role="alert">{errorMessage(remove.error, "The bill could not be deleted.")}</p>}
      {list.length > 5 && <button type="button" className="wt-all" onClick={() => more(!all)}>{all ? "Show fewer" : `Show all ${list.length}`}</button>}
    </Section>
  );
}
