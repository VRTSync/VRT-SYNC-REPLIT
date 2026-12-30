import { SupportCard } from "../support/Queue";
import { useBadge } from "../support/common";
import { useState } from "react";
import { Link } from "wouter";
import { PageBand } from "../ui/PageBand";
import { Tag } from "../ui/Tag";
import { Section } from "../ui/Section";
import { Icon } from "../shell/icons";
import { useCommunity } from "../community";
import {
  useStaff,
  type Home,
  type Problem,
  detailUrl,
  setupUrl,
  order,
  icons,
  labels,
} from "../staff/model";
import { State, Place, Progress } from "../staff/Common";
import { useStartOnboarding } from "../staff/CommunityPanel";
function jump(id: string) {
  const el = document.getElementById(id);
  el?.focus();
  el?.scrollIntoView({ block: "start" });
}
export function Issue({ p, index, id }: { p: Problem; index: number; id: string }) {
  const c = useCommunity(),
    key = encodeURIComponent(p.id);
  const props = {
    "data-testid": `problem-${id}-${index}`,
    className: "st-chip " + p.color,
    children: (
      <>
        <Icon name="alert" size={14} />
        {p.text}
      </>
    ),
  };
  if (p.target === "support") return <Link {...props} href={"/support?communityId=" + key} />;
  if (p.target === "people")
    return <a {...props} href={detailUrl(id) + "?tab=people"} />;
  const href =
    p.target === "schedule"
      ? "/schedule"
      : p.target === "contract"
        ? `/schedule/contract/${key}/edit`
        : `/synchub/items/${key}`;
  return <Link {...props} href={href} onClick={() => c.setActive(id)} />;
}
export default function StaffHome() {
  const {open} = useBadge();
  const start = useStartOnboarding();
  const q = useStaff<Home>("home"),
    [all, show] = useState(false);
  if (!q.data || q.error) return <State error={q.isError} retry={q.refetch} />;
  const { counts: n, onboarding, attention } = q.data;
  return (
    <div className="st-page" data-testid="staff-home">
      <PageBand
        kicker="VRTSYNC STAFF"
        title="Customers"
        icon="home"
        sub={
          <>
            <Tag>{n.live + n.paused + n.setup} communities</Tag>{" "}
            <Tag>{n.people} people</Tag>
          </>
        }
        actions={
          <>
            <Link
              className="btn btn-secondary"
              href="/users?add=1"
              data-testid="home-user"
            >
              + User
            </Link>
            {start.button}
          </>
        }
      />
      {start.panel}
      <div className="st-counts">
        {(["setup", "attention"] as const).map((k) => (
          <button key={k} data-testid={"count-" + k} onClick={() => jump(k)}>
            <Icon name={k === "setup" ? "building" : "alert"} />
            <b>{n[k]}</b>
            {k === "setup" ? "Onboarding" : "Need attention"}
          </button>
        ))}
        <Link data-testid="count-support" href="/support"><Icon name="inbox"/><b>{open ?? "—"}</b>Open support requests</Link>
        <Link data-testid="count-live" href="/communities?stage=live">
          <Icon name="check" />
          <b>{n.live}</b>Live
        </Link>
      </div>
      <div id="setup" tabIndex={-1}>
        <Section title="Onboarding" icon="building" count={n.setup}>
          {!onboarding.length ? (
            "Nobody is being onboarded. Start one when a customer signs."
          ) : (
            <div className="st-grid">
              {[...onboarding]
                .sort(
                  (a, b) =>
                    Number(b.stalled) - Number(a.stalled) ||
                    b.stepsDone - a.stepsDone,
                )
                .map(
                  ({ community: r, next, steps, stepsDone, why, stalled }) => (
                    <article className="st-tile" key={r.id}>
                      <Link
                        className="st-stretch"
                        data-testid={"setup-" + r.id}
                        href={setupUrl(r.id)}
                      >
                        <Place row={r} />
                      </Link>
                      <Progress n={stepsDone} />
                      <div className="st-icons">
                        {order.slice(0, 5).map(
                          (k) =>
                            k !== "live" && (
                              <span
                                key={k}
                                className={steps[k].state}
                                title={labels[k]}
                              >
                                <Icon
                                  name={
                                    steps[k].state === "done"
                                      ? "tick"
                                      : icons[k]
                                  }
                                  size={17}
                                />
                              </span>
                            ),
                        )}
                      </div>
                      <p className={stalled ? "st-stalled" : ""}>{why}</p>
                      <Link
                        className="btn btn-secondary"
                        href={setupUrl(r.id) + "?step=" + next}
                        data-testid={"next-" + r.id}
                      >
                        Next: {labels[next]}
                      </Link>
                    </article>
                  ),
                )}
            </div>
          )}
        </Section>
      </div>
      <div className="sp-home"><div id="attention" tabIndex={-1}>
        <Section
          title="Need attention"
          icon="alert"
          tone={n.attention ? "red" : "teal"}
          count={n.attention}
          action={
            <Link
              className="vrt-sec-action"
              href="/communities"
              data-testid="all-communities"
            >
              All communities
            </Link>
          }
        >
          {!attention.length &&
            "No community needs attention. New problems show up here first."}
          {attention
            .slice(0, all ? undefined : 8)
            .map(({ community: r, problems }) => (
              <div key={r.id} className="st-row">
                <a
                  className="st-stretch"
                  href={detailUrl(r.id)}
                  data-testid={"attention-" + r.id}
                >
                  <Place row={r} />
                </a>
                <div className="st-issues">
                  {problems.map((p, i) => (
                    <Issue key={i} p={p} index={i} id={r.id} />
                  ))}
                </div>
                <span style={{ whiteSpace: "nowrap" }}>Open ›</span>
              </div>
            ))}
          {!all && attention.length > 8 && (
            <button
              className="btn btn-secondary"
              onClick={() => show(true)}
              data-testid="attention-all"
            >
              Show all
            </button>
          )}
        </Section>
      </div><SupportCard/></div>
    </div>
  );
}
