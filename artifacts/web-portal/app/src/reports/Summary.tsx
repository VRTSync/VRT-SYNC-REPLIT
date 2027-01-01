import type { ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { date } from "../invoices/model";
import { catColor, catLabel } from "../schedule/model";
import { CategoryTile } from "../synchub/CategoryTile";
import { Section } from "../ui/Section";
import { StatStrip } from "../ui/StatStrip";
import { Mini } from "../water/Graph";
import { big, words, type Water } from "../water/model";
import { dollars, many, type PropertyReport as Report } from "./model";
import { together } from "./water";

const day = (iso: string) => date(iso, { month: "short", day: "numeric" });
const SHOWN = 3;
/** The whole property on one screen. The full lists are in the board packet, and every card opens the page they live on. */
export function Summary({ r, water, period, packet }: { r: Report; water: { data?: Water; isError: boolean }; period: string; packet: () => void }) {
  const [, go] = useLocation();
  const decisions = r.open.filter((w) => w.decision),
    done = r.services.filter((s) => s.state === "done"),
    late = r.services.filter((s) => s.state === "late"),
    next = r.services.filter((s) => s.state === "next");
  const kinds = new Map<string, number>();
  for (const w of r.finished) kinds.set(w.category, (kinds.get(w.category) ?? 0) + 1);
  const bars = [...kinds].sort((a, b) => b[1] - a[1]);
  const wet = water.data && together(water.data);
  return (
    <div className="rp-body">
      <StatStrip
        data-testid="report-counts"
        items={[
          { value: r.finished.length, label: "Work orders finished", tone: "done" },
          { value: done.length, label: "Contract services done", tone: "count" },
          { value: r.open.length, label: "Open today", tone: "open", onClick: () => go("/synchub") },
          { value: decisions.length, label: "Need a decision", tone: "wait", onClick: () => go("/synchub") },
        ]}
      />
      <div className="rp-cards">
        <Section title="Needs a decision" icon="alert" tone={decisions.length ? "amber" : "gray"} flush data-testid="report-decisions">
          {decisions.length ? decisions.slice(0, SHOWN).map((w) => (
            <Link key={w.id} href={"/synchub/items/" + w.id} className="rp-ask">
              <CategoryTile row={w} />
              <span><b>{w.title}</b><small>{w.waiting}</small></span>
              {w.priceCents != null && <strong>{dollars(w.priceCents)}</strong>}
            </Link>
          )) : <None>Nothing is waiting for a yes or no.</None>}
          {decisions.length > SHOWN && <Link href="/synchub" className="rp-more">{many(decisions.length - SHOWN, "more", "more")}</Link>}
        </Section>

        <Section title="Contract services" icon="calendar" tone="teal" flush data-testid="report-services">
          {late.length + next.length + done.length === 0 ? <None>No contract services on the schedule yet.</None> : (
            <ul className="rp-facts">
              {late.length > 0 ? <Fact tone="late" label={`${late.length} late`} text={late[0].name} sub={`Was due ${day(late[0].day)}${rest(late.length)}`} /> : <Fact tone="good" label="On time" text="Nothing is late" />}
              {next.length > 0 ? <Fact label={`${next.length} coming up`} text={next[0].name} sub={`Due by ${day(next[0].day)}${rest(next.length)}`} /> : <Fact label="Coming up" text="Nothing due in the next 30 days" />}
              {done.length > 0 && <Fact label="Last done" text={done[0].name} sub={day(done[0].day)} />}
            </ul>
          )}
          <Link href="/schedule" className="rp-more">Open the Schedule</Link>
        </Section>

        <Section title="Where the work was" icon="check" tone="teal" flush data-testid="report-finished">
          {bars.length ? (
            <ul className="rp-list is-bars is-kinds">
              {bars.map(([k, n]) => <li key={k}><span>{catLabel(k)}</span><i aria-hidden="true"><em style={{ width: `${(n / bars[0][1]) * 100}%`, background: catColor(k) }} /></i><b>{n}</b></li>)}
            </ul>
          ) : <None>No work orders were finished {period}.</None>}
          {r.finished.length > 0 && <button type="button" className="rp-more" onClick={packet}>See {r.finished.length === 1 ? "it" : `all ${r.finished.length}`} in the board packet</button>}
        </Section>

        <Section title="Water" icon="water" tone="teal" flush data-testid="report-water">
          {wet ? (
            <div className="rp-water">
              <p>
                <b>{big(wet.total)} gallons</b> in {wet.year}
                <small>{wet.c.pct === null ? `No ${wet.year - 1} bills to compare with yet` : <><strong className={wet.c.pct > 5 ? "up" : ""}>{words(wet.c.pct).replace(/^t/, "T")}</strong> the same months of {wet.year - 1}</>}</small>
              </p>
              <Mini meter={wet.meter} year={wet.year} by="gallons" />
              {wet.look.length > 0 && <Link href="/water" className="rp-odd"><span className="rp-dot" />{many(wet.look.length, "month")} worth a look</Link>}
            </div>
          ) : water.isError ? <None>The water numbers could not load.</None> : water.data ? <None>No water bills yet. VRTSync adds them for you.</None> : <None>Loading</None>}
          <Link href="/water" className="rp-more">Open Water</Link>
        </Section>
      </div>
    </div>
  );
}
const rest = (n: number) => (n > 1 ? `, and ${n - 1} more` : "");
const None = ({ children }: { children: ReactNode }) => <p className="rp-none">{children}</p>;
const Fact = ({ label, text, sub, tone }: { label: string; text: string; sub?: string; tone?: "late" | "good" }) => (
  <li className={tone ? "is-" + tone : ""}><i>{label}</i><span><b>{text}</b>{sub && <small>{sub}</small>}</span></li>
);
