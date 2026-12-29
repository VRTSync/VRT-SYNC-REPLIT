import type { ReactNode } from "react";
import { Icon } from "../shell/icons";
import { HubMark } from "../ui/HubMark";
import type { EmptyCase, ViewerKind } from "./model";

export function ListHead() {
  return (
    <div className="sh-lhead" data-testid="list-headings">
      <span /><span>Work order</span><span>Status</span><span className="wcol2">Waiting on</span><span className="sh-when">Last activity</span>
    </div>
  );
}

export function LoadingRows() {
  return (
    <div className="sh-list" role="status" aria-label="Loading work orders" data-testid="state-loading">
      <ListHead />
      {[1, 2, 3, 4, 5].map((n) => (
        <div className="sk-row" key={n} data-testid="row-shimmer">
          <span className="sk-tile" />
          <div>
            <span className="vrt-skel" style={{ width: "60%", height: 12 }} />
            <span className="vrt-skel" style={{ width: "40%", marginTop: 8 }} />
          </div>
          <span className="vrt-skel" style={{ width: "70%" }} />
          <span className="vrt-skel wcol2" style={{ width: "80%" }} />
          <span className="vrt-skel sh-when" style={{ width: "60%", marginLeft: "auto" }} />
        </div>
      ))}
    </div>
  );
}

export function LoadError({ onRetry, busy }: { onRetry: () => void; busy: boolean }) {
  return (
    <div className="sh-err" role="alert" data-testid="state-error">
      <div className="ic">
        <svg width={24} height={24} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M5 12.55a11 11 0 0114.08 0M1.42 9a16 16 0 0121.16 0M8.53 16.11a6 6 0 016.95 0" /><line x1="12" y1="20" x2="12.01" y2="20" />
        </svg>
      </div>
      <b>Couldn't load SyncHub</b>
      Check your connection and try again. Nothing you've sent is lost.
      <div><button type="button" className="btn btn-primary" onClick={onRetry} disabled={busy} data-testid="button-try-again"><Icon name="refresh" size={15} /> Try again</button></div>
    </div>
  );
}

export function NoAccess({ contractor, onChoose }: { contractor: boolean; onChoose?: () => void }) {
  return (
    <div className="sh-err" data-testid="state-no-access">
      <div className="ic quiet"><Icon name="lock" size={24} /></div>
      <h1 className="sh-errttl">You're not on this property any more</h1>
      {contractor ? "Your company's contract here has ended or you were taken off this property." : "You were removed from this property."}
      {onChoose && <div><button type="button" className="btn btn-secondary" onClick={onChoose} data-testid="button-choose-property">Choose another property</button></div>}
    </div>
  );
}

export function CrewFeaturesOff({ company }: { company: string }) {
  return (
    <div className="vrt-state-card" data-testid="state-crew-features-off">
      <p className="vrt-state-copy">Crew features aren't on for {company}, so jobs come to your Account Manager.</p>
    </div>
  );
}

interface EmptyProps { create?:ReactNode; reason: EmptyCase; viewer: ViewerKind; property: string; company: string; q: string; onClear: () => void }
export function Empty({ create, reason, viewer, property, company, q, onClear }: EmptyProps) {
  const crew = `When ${company} puts you on a job, it shows up here.`;
  const states: Record<EmptyCase, { icon: ReactNode; quiet?: boolean; title: string; copy: string }> = {
    no_match: { icon: <Icon name="search" size={22} />, quiet: true, title: q ? `No work orders match “${q}”` : "No work orders match these filters", copy: "Search looks at the number, title, description and location." },
    brand_new: { icon: <HubMark size={26} />, title: "No work orders yet", copy: viewer === "crew" ? crew : `Service Requests and Extra Work for ${property} will show up here.` },
    needs_me: { icon: <Icon name="tick" size={24} />, title: "Nothing needs you", copy: "When a work order is waiting on you it shows up here." },
    late: {
      icon: <Icon name="check" size={24} />,
      title: "Nothing is late",
      copy: "Every work order with a planned date is on time.",
    },
    unread: { icon: <Icon name="tick" size={24} />, title: "You're all caught up", copy: "No new messages or changes since you last looked." },
    done: { icon: <Icon name="clock" size={22} />, quiet: true, title: "Nothing finished yet", copy: "Completed, closed, cancelled and declined work orders land here." },
    open: { icon: <Icon name="tick" size={24} />, title: "No open work orders", copy: viewer === "crew" ? crew : `Everything at ${property} is done.` },
  };
  const s = states[reason];
  return (
    <div className="sh-list">
      <div className="sh-empty" data-testid={"state-empty-" + reason.replace("_", "-")}>
        <div className={"sh-eico" + (s.quiet ? " quiet" : "")}>{s.icon}</div>
        <b>{s.title}</b>
        <p>{s.copy}</p>
        {reason === "brand_new" && create}
        {reason === "no_match" && <div><button type="button" className="btn btn-secondary" onClick={onClear} data-testid="button-empty-clear">Clear search and filters</button></div>}
      </div>
    </div>
  );
}
