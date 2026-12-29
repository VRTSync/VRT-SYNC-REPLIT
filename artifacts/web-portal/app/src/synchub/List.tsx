import {LimitWindow} from './LimitWindow';
import {useMe} from '../session';
import {useMutation,useQueryClient} from "@tanstack/react-query";
import {requestCrew} from "./api";
import { ItemPanel } from "./item/ItemView";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { ApiError } from "../api";
import { Icon } from "../shell/icons";
import { HubMark } from "../ui/HubMark";
import { PageBand } from "../ui/PageBand";
import { ALL, useHubList, type HubProperty, type HubRow } from "./api";
import { dollars, buildQuery, emptyCase, footText, groupRows, needYou, offersNeedsMe, parseQuery, subLine, type ViewerKind } from "./model";
import { Row } from "./Row";
import { CrewFeaturesOff, Empty, ListHead, LoadError, LoadingRows, NoAccess } from "./States";
import { Toolbar, type Patch } from "./Toolbar";

/** Done and closed grows by this many rows at a time, whatever the API's page size. */
const DONE_STEP = 25;

interface ListProps { communityId: string; communityName: string; viewer: ViewerKind; company: string; onLeave?: () => void; onProperty: (id: string) => void; onBack?: () => void }

export function List({ communityId, communityName, viewer, company, onLeave, onProperty, onBack }: ListProps) {
  const [changing,change]=useState(false), [saved,toast]=useState(false);
  useEffect(()=>{if(saved){const timer=setTimeout(()=>toast(false),3500);return ()=>clearTimeout(timer)}},[saved]);
  const search = useSearch();
  const [location, navigate] = useLocation();
  const needsMe = offersNeedsMe(viewer);
  const query = parseQuery(search, needsMe);
  const list = useHubList(communityId, query);

  // Read the address when it is needed: the search box writes to it 250 ms late.
  const patch: Patch = (p) => navigate(location + buildQuery(window.location.search, p), { replace: true });
  const [text, setText] = useSearchText(query.q, (q) => patch({ q }));
  const clearAll = () => {
    setText("");
    patch({ category: null, kind: null, finished: null, q: null });
  };

  // How far Done and closed is opened up. A new choice starts again from the top.
  const item = new URLSearchParams(search).get("item");
  const listUrl = location + buildQuery(search, { item: null, new:null, asset:null, followUp:null });
  const view = JSON.stringify(query);
  const [opened, setOpened] = useState(() => {
    try {
      if (sessionStorage.getItem("synchub:restore") === listUrl)
        return { view, limit: Number(sessionStorage.getItem("synchub:limit")) || DONE_STEP };
    } catch {
      /* Storage can be disabled. */
    }
    return { view, limit: DONE_STEP };
  });
  const limit = opened.view === view ? opened.limit : DONE_STEP;

  const restored = useRef(false);
  useEffect(() => {
    try {
      if (list.data && !restored.current) {
        restored.current = true;
        if (sessionStorage.getItem("synchub:restore") === listUrl) {
          document.getElementById("page-content")?.scrollTo(0, Number(sessionStorage.getItem("synchub:scroll")));
          sessionStorage.removeItem("synchub:restore");
        }
      }
      sessionStorage.setItem("synchub:lastList", listUrl);
      if (item) sessionStorage.setItem("synchub:limit", String(limit));
      if (item)
        sessionStorage.setItem("synchub:scroll", String(document.getElementById("page-content")?.scrollTop ?? 0));
    } catch {
      /* Storage can be disabled. */
    }
  }, [listUrl, item, !!list.data]);

  if (list.error instanceof ApiError && list.error.status === 403)
    return <NoAccess contractor={viewer === "am" || viewer === "crew"} onChoose={onLeave} />;

  // Pages carry the question they answer, so rows held over from the last choice keep their own wording.
  const first = list.data?.pages[0];
  const last = list.data?.pages.at(-1);
  const counts = last?.counts ?? null;
  const need = needsMe && counts ? counts.needs_me : 0;
  const all = communityId === ALL;
  const createButton = (target:string) => first?.viewer.canCreate && (
    <button type="button" className="btn btn-primary" data-testid={"new-order-"+target} onClick={()=>navigate(location+buildQuery(search,{new:viewer==="am"?"extra_work":"service_request",item:null,followUp:null}))}>+ New work order</button>
  );
  const band = (
    <PageBand
      iconNode={<HubMark />}
      kicker="SyncHub"
      title={communityName}
      tag={need > 0 && <button type="button" className="vrt-tag vrt-tag--caps sh-need" onClick={() => patch({ filter: "needs_me", finished: null })} data-testid="button-need-you">{needYou(need)}</button>}
      sub={
        <>
          <span className="sh-about">{subLine(viewer, company, !all)}</span>
          {/* Phone browser: where things stand, in one line. */}
          <span className="sh-now" data-testid="synchub-now">
            {counts
              ? [needsMe && !need && "You're all caught up", `${counts.open} open`, counts.late > 0 && `${counts.late} late`].filter(Boolean).join(" · ")
              : "Loading"}
          </span>
        </>
      }
      data-testid="band-synchub"
    />
  );
  if (first?.crewFeaturesOff) return <>{band}<CrewFeaturesOff company={company} /></>;

  // The chosen chip lights up at once; with none chosen, the last load decided it.
  const chip = query.filter ?? (first && (!list.isPlaceholderData || !first.query.filter) ? first.filter : null);

  let ordered: HubRow[]=[];
  let body;
  if (!first || !counts) {
    body = list.isError ? <LoadError onRetry={() => void list.refetch()} busy={list.isFetching} /> : <LoadingRows />;
  } else {
    const loaded = uniqueRows(list.data!.pages.flatMap((p) => p.items));
    const rows = first.filter === "done" ? loaded.slice(0, limit) : loaded;
    const more = list.hasNextPage || rows.length < loaded.length;
    const showMore = () => {
      if (first.filter === "done") {
        // After a failed load the rows never came, so ask again without skipping ahead.
        if (limit <= loaded.length) setOpened({ view, limit: limit + DONE_STEP });
        if (limit + DONE_STEP <= loaded.length || !list.hasNextPage) return;
      }
      // A place in the list can disappear while it is open; loading from the top finds it again.
      if (list.isFetchNextPageError) void list.refetch().then((r) => { if (!r.isError) void list.fetchNextPage(); });
      else void list.fetchNextPage();
    };
    const open = (id: string) => navigate(location + buildQuery(window.location.search, { item: id }));
    const draw = (items: HubRow[]) => items.map((r) => <Row key={r.id} row={r} onOpen={open} />);
    const groups = needsMe && first.filter === "open" && (first.query.sort ?? "needs_me") === "needs_me" ? groupRows(rows, counts, more) : null;
    if (!list.isPlaceholderData) ordered=groups?[...groups.mine,...groups.rest]:rows;
    body = (
      <div className={list.isPlaceholderData ? "sh-stale" : undefined} aria-busy={list.isPlaceholderData}>
        {rows.length === 0 ? (
          <Empty create={createButton("empty")} reason={emptyCase(first.query, first.filter, counts)} viewer={viewer} property={all ? "your properties" : communityName} company={company} q={first.query.q} onClear={clearAll} />
        ) : first.properties ? (
          <div data-testid="list-properties">
            <ListHead />
            {first.properties.map((p) => (
              <Property key={p.id} property={p} onOpen={() => onProperty(p.id)}>{draw(p.items)}</Property>
            ))}
          </div>
        ) : (
          <div className="sh-list" data-testid="list-items">
            <ListHead />
            {groups ? (
              <>
                {groups.mine.length > 0 && <h2 className="sh-group" data-testid="group-waiting"><Icon name="alert" size={13} /> Waiting on you · {groups.mineTotal}</h2>}
                {draw(groups.mine)}
                {groups.rest.length > 0 && <h2 className="sh-group g2" data-testid="group-rest">Everything else · {groups.restTotal}</h2>}
                {draw(groups.rest)}
              </>
            ) : draw(rows)}
            <div className="sh-foot">
              <span data-testid="text-list-count">{footText(first.filter, rows.length, counts)}</span>
              {list.isFetchNextPageError && <span role="alert" data-testid="text-more-error">Couldn't load more.</span>}
              {more && (
                <button type="button" className="linkbtn" onClick={showMore} disabled={list.isFetching} data-testid="button-show-more">
                  {list.isFetchingNextPage ? "Loading…" : list.isFetchNextPageError ? "Try again" : "Show more"}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      {item && <ItemPanel id={item} rows={ordered} filter={chip} />}
      {onBack && <button type="button" className="linkbtn sh-back" onClick={onBack} data-testid="back-all-properties">‹ All properties</button>}
      {band}
      {saved&&<div className="ib-toast" role="status">Limit saved</div>}
      {changing&&first?.community&&<LimitWindow community={first.community} staff={viewer==='staff'} close={()=>change(false)} done={()=>{change(false);toast(true)}}/>}
      <div className="sh-tabrow">
        <div className="usr-tabs" role="tablist" aria-label="SyncHub sections">
          <button type="button" role="tab" id="sh-tab-work-orders" aria-selected="true" aria-controls="sh-panel" className="usr-tab is-active" data-testid="tab-work-orders">
            <span>Work orders</span>
            <span className={"usr-tab-pill" + (need > 0 ? " hot" : "")} data-testid="pill-work-orders">{counts ? (need > 0 ? `${need} for you` : `${counts.open} open`) : "–"}</span>
          </button>
        </div>
        {viewer!=="crew"&&first?.community?.approvalLimitCents!=null&&<span className="hf-limit" data-testid="approval-limit">Approval limit <b>{dollars(first.community.approvalLimitCents)}</b> {['pm','staff'].includes(viewer)&&<button className="linkbtn" data-testid="limit-change" onClick={()=>change(true)}>Change</button>}</span>}
        {viewer !== "crew" && <Link href="/schedule" className="sh-schedlink" data-testid="link-contract-schedule"><Icon name="calendar" size={15} /> Contract schedule ›</Link>}
      </div>
      <div id="sh-panel" role="tabpanel" aria-labelledby="sh-tab-work-orders" className="sh">
        <Toolbar query={query} filter={chip} counts={counts} needsMe={needsMe} text={text} onText={setText} onChange={patch} onClear={clearAll} />
        {body}
        {viewer==="am" && first?.viewer.crewFeatures===false && !list.isError && !list.isPlaceholderData && <RequestCrew requested={first.viewer.crewFeaturesRequestedAt} force={new URLSearchParams(search).get('crew')==='request'}/>}
        {viewer === "crew" && (
          <div className="ro-note" data-testid="text-crew-note">
            <Icon name="eye" size={18} /> You see the jobs you're on. Prices aren't shown. Open a job to read {company}'s instructions and mark it done.
          </div>
        )}
      </div>
    </>
  );
}

/** One property on the list across all of them. Past three work orders, the rest are inside the property. */
function Property({ property: p, onOpen, children }: { property: HubProperty; onOpen: () => void; children: ReactNode }) {
  const hidden = p.total - p.items.length;
  const hiddenNeeds = p.needsMe - p.items.filter((r) => r.needsMe.needs).length;
  return (
    <section className="sh-prop" aria-labelledby={"prop-" + p.id} data-testid={"property-" + p.id}>
      <h2 id={"prop-" + p.id}>
        <button type="button" onClick={onOpen} data-testid={"open-property-" + p.id}>{p.name}</button>
        <small>
          {p.needsMe > 0 && <><b>{p.needsMe}</b> {p.needsMe === 1 ? "needs" : "need"} you</>}
          {p.needsMe > 0 && p.late > 0 && " · "}
          {p.late > 0 && <><b className="late">{p.late}</b> late</>}
        </small>
      </h2>
      <div className="sh-list">
        {children}
        {hidden > 0 && (
          <button type="button" className="sh-all" onClick={onOpen} data-testid={"see-all-" + p.id}>
            <span><b>See all {p.total}</b> at {p.name}{hiddenNeeds > 0 && `, ${hiddenNeeds} more for you`}</span>
            <Icon name="caret" size={16} />
          </button>
        )}
      </div>
    </section>
  );
}

/** An item that moved between two page loads can come back twice. The first copy wins. */
function uniqueRows(rows: HubRow[]) {
  const seen = new Set<string>();
  return rows.filter((r) => !seen.has(r.id) && seen.add(r.id));
}

/** What's in the search box. The address follows 250 ms after the last keystroke, or at once when cleared. */
function useSearchText(q: string, write: (q: string) => void) {
  const [text, setText] = useState(q);
  const sent = useRef(q);
  const save = useRef(write);
  save.current = write;
  useEffect(() => {
    // Changed somewhere else (Back, a link): show that.
    if (q === sent.current) return;
    sent.current = q;
    setText(q);
  }, [q]);
  useEffect(() => {
    const next = text.trim();
    if (next === sent.current) return;
    const t = window.setTimeout(() => { sent.current = next; save.current(next); }, next ? 250 : 0);
    return () => window.clearTimeout(t);
  }, [text]);
  return [text, setText] as const;
}

function RequestCrew({ requested, force }: { requested: string | null; force: boolean }) {
  const cache = useQueryClient(),
    ref = useRef<HTMLDivElement>(null);
  const key = "synchub:hide-crew:" + useMe().data!.user.id;
  const [hidden, hide] = useState(() => {
    try {
      return localStorage.getItem(key) === "1";
    } catch {
      return false;
    }
  });
  const request = useMutation({
    mutationFn: requestCrew,
    onSuccess: () => {
      void cache.invalidateQueries({ queryKey: ["synchub", "list"] });
    },
  });
  useEffect(() => {
    if (force) ref.current?.scrollIntoView({ block: "center" });
  }, [force]);
  const date = requested || request.data?.requestedAt;
  if (hidden && !force) return null;
  return (
    <div className="hf-crew" ref={ref} data-testid="crew-request">
      <span>
        <Icon name="users" size={20} />
      </span>
      {date || request.isSuccess ? (
        <div>
          <b>
            Crew features requested{" "}
            {new Date(date || Date.now()).toLocaleDateString("en-US", { month: "short", day: "numeric" })}.
          </b>{" "}
          VRTSync will be in touch. You'll get an alert when they're on.
        </div>
      ) : (
        <>
          <div>
            <b>Want your crews to use VRTSync?</b>Put a crew on a job, give them instructions, and let them mark it
            done from their phone. This is an optional add-on; VRTSync will contact you about it.
            {request.isError && <p role="alert">{request.error.message}</p>}
          </div>
          <aside>
            <button
              className="btn btn-secondary"
              data-testid="crew-not-now"
              disabled={request.isPending}
              onClick={() => {
                try {
                  localStorage.setItem(key, "1");
                } catch {
                  /* browser storage unavailable */
                }
                hide(true);
                if (force) {
                  const p = new URLSearchParams(location.search);
                  p.delete("crew");
                  history.replaceState(history.state, "", location.pathname + "?" + p);
                }
              }}
            >
              Not now
            </button>
            <button
              className="btn btn-primary"
              data-testid="request-crew"
              disabled={request.isPending}
              onClick={() => request.mutate()}
            >
              Request crew features
            </button>
          </aside>
        </>
      )}
    </div>
  );
}
