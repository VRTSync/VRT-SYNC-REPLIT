import { Conversation } from "../conversation/Conversation";
import {useActiveAction} from "../actions/register";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useFocusTrap } from "../../schedule/useFocusTrap";
import { useMe } from "../../session";
import { useCommunity } from "../../community";
import { Section } from "../../ui/Section";
import {
  bannerSeen,
  getItem,
  getHistory,
  markRead,
  markUnread,
  type HubRow,
  type HubPhoto,
  type HubItem,
} from "../api";
import { buildQuery, viewerKind, type Filter, eventTime } from "../model";
import { ItemHeader, type Position } from "./ItemHeader";
import { Tracker } from "./Tracker";
import { NextStep } from "./NextStep";
import { Details } from "./Details";
import { History, HistoryText } from "./History";
import { Photos, Thumbnails } from "./Photos";
import { PhotoViewer } from "./PhotoViewer";
const WhereMap = lazy(() => import("./WhereMap").then((m) => ({ default: m.WhereMap })));
import { ItemState } from "./ItemStates";

export function FullItem({ id }: { id: string }) {
  const [, navigate] = useLocation();
  const { activeId, ready, setActive } = useCommunity();
  // ItemView owns the loading and polling; this only listens for which property the work order belongs to.
  const place = useQuery({
    queryKey: ["synchub", "item", id],
    queryFn: ({ signal }) => getItem(id, signal),
    staleTime: 15000,
    retry: false,
  }).data?.communityId;
  const settled = useRef<string | null>(null),
    initial = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!ready) return;
    if (initial.current === undefined) initial.current = activeId;
    if (settled.current !== id) {
      // Someone who picks another property while this loads is leaving; otherwise follow the work order.
      if (!place) {
        if (initial.current !== activeId) navigate("/synchub");
        return;
      }
      settled.current = id;
      initial.current = place;
      if (place !== activeId) setActive(place);
      return;
    }
    if (activeId !== place && place) navigate("/synchub");
  }, [ready, activeId, place, id, setActive, navigate]);
  useEffect(() => {
    document.getElementById("page-content")?.scrollTo(0, 0);
  }, [id]);
  function back() {
    let url = "/synchub";
    try {
      const saved = sessionStorage.getItem("synchub:lastList");
      if (saved && /^\/synchub(\?|$)/.test(saved)) url = saved;
      sessionStorage.setItem("synchub:restore", url);
    } catch {
      /* Private browsing */
    }
    navigate(url);
  }
  return (
    <section className="vrt-page vrt-synchub">
      <ItemView id={id} close={back} />
    </section>
  );
}
export function ItemPanel({ id, rows = [], filter }: { id: string; rows?: HubRow[]; filter?: Filter | null }) {
  const [location, navigate] = useLocation();
  const ref = useRef<HTMLDivElement>(null);
  const swap = (item: string | null) =>
    navigate(location + buildQuery(window.location.search, { item }), { replace: true });
  const close = () => swap(null);
  const [viewing, setViewing] = useState(false);
  const action=useActiveAction();
  const trap = useFocusTrap(ref, close, !viewing && !action);
  const index = rows.findIndex((r) => r.id === id);
  const position =
    index < 0
      ? undefined
      : {
          index,
          count: rows.length,
          filter: filter?.replace("_", " ") ?? "open",
          step: (n: number) => swap(rows[index + n].id),
        };
  useEffect(() => {
    ref.current?.scrollTo(0, 0);
    ref.current?.focus();
  }, [id]);
  return (
    <div
      className="ib-shade"
      data-testid="item-shade"
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Work order"
        className="ib-panel"
        data-testid="item-panel"
        tabIndex={-1}
        ref={ref}
        onKeyDown={trap}
      >
        <ItemView key={id} id={id} close={close} position={position} onViewer={setViewing} />
      </div>
    </div>
  );
}
function ItemView({
  id,
  close,
  position,
  onViewer,
}: {
  id: string;
  close: () => void;
  position?: Position;
  onViewer?: (active: boolean) => void;
}) {
  const role = useMe().data?.user.role ?? "",
    viewer = viewerKind(role);
  const cache = useQueryClient();
  const key = ["synchub", "item", id];
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => getItem(id, signal),
    staleTime: 15000,
    refetchOnWindowFocus: true,
    refetchInterval: 30000,
    retry: false,
  });
  const item = query.data;
  const history = useQuery({
    queryKey: ["synchub", "history", id],
    queryFn: ({ signal }) => getHistory(id, signal),
    enabled: !!item && viewer !== "crew" && !query.isError,
    refetchInterval: 30000,
    retry: false,
  });
  const [message, toast] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const read = useRef(false);
  const refresh = () => {
    for (const group of ["list", "needs-you"]) void cache.invalidateQueries({ queryKey: ["synchub", group] });
  };
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => toast(""), 3500);
    return () => clearTimeout(timer);
  }, [message]);
  useEffect(() => {
    if (!item || read.current || query.isError || query.isFetching) return;
    read.current = true;
    if (!item.lanes?.some((l) => l.unread)) return;
    void markRead(id)
      .then(() => {
        cache.setQueryData<HubItem>(
          key,
          (old) => old && { ...old, lanes: old.lanes?.map((l) => ({ ...l, unread: 0 })) },
        );
        refresh();
      })
      .catch(() => toast("Couldn't mark as read"));
  }, [item, query.isError, query.isFetching]);
  async function unread() {
    try {
      await markUnread(id);
      refresh();
      void cache.invalidateQueries({ queryKey: key });
      toast("Marked as unread");
    } catch (e) {
      toast((e as Error).message);
    }
  }
  async function dismiss(eventId: string) {
    setBusy(true);
    try {
      await bannerSeen(id, eventId);
      cache.setQueryData<HubItem>(key, (old) =>
        old?.rerouteBanner?.eventId === eventId ? { ...old, rerouteBanner: null } : old,
      );
      void cache.invalidateQueries({ queryKey: key });
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const instructions = (item?.instructions ?? []).map((m) => ({
    ...m,
    photos: m.photos.map((p) => ({ ...p, by: m.author.replace(/^From /, ""), at: m.at, kind: "message_photo" })),
  }));
  const photos = [...(item?.photos ?? []), ...instructions.flatMap((m) => m.photos)];
  const start = photos.findIndex((p) => p.fileId === photo);
  const visible = start >= 0 && !query.isError;
  useEffect(() => {
    onViewer?.(visible);
    return () => onViewer?.(false);
  }, [visible, onViewer]);
  if (!item || query.isError)
    return <ItemState viewer={viewer} error={query.error} close={close} retry={() => void query.refetch()} />;
  const events = viewer === "crew" || history.isError ? [] : (history.data?.events ?? []);
  const open = (p: HubPhoto) => setPhoto(p.fileId);
  const banner = item.rerouteBanner;
  const company = item.contractor?.name ?? "the office";
  return (
    <article className="ib-item" data-testid="hub-item">
      {message && (
        <div className="ib-toast" role="status">
          {message}
        </div>
      )}
      <div className="ib-columns">
        <div className="ib-main">
          <header className="ib-hero">
            <ItemHeader
              item={item}
              panel={!!onViewer}
              position={position}
              close={close}
              toast={toast}
              unread={unread}
            />
            <Tracker item={item} events={events} />
            <NextStep item={item} events={events} />
            {viewer === "board" && <p>Talk to the HOA Admin in Board only.</p>}
          </header>
          {banner && (
            <div className="ib-banner" data-testid="banner">
              <div>
                <HistoryText text={banner.text} />
              </div>
              <button
                className="btn"
                data-testid="banner-seen"
                disabled={busy}
                onClick={() => dismiss(banner.eventId)}
              >
                Got it
              </button>
            </div>
          )}
          <Section title="Description" icon="file" tone="navy" data-testid="description">
            <div className="ib-text">{item.description || <span className="ib-muted">No description.</span>}</div>
          </Section>
          <Photos item={item} open={open} />
          {viewer === "crew" && (
            <Section title={"Instructions from " + company} icon="inbox" tone="amber" data-testid="instructions">
              {instructions.length
                ? instructions.map((m, n) => (
                    <div className="ib-instruction" key={n}>
                      <b>From {company}</b> · {eventTime(m.at)}
                      <div className="ib-text">{m.body}</div>
                      <Thumbnails photos={m.photos} open={open} />
                    </div>
                  ))
                : "No instructions from the office yet."}
            </Section>
          )}
          {viewer !== "crew" && !!item.lanes?.length && <Conversation key={item.id} item={item} viewer={viewer} toast={toast} onViewer={onViewer} />}
        </div>
        <div className="ib-side">
          <Details item={item} />
          <Suspense fallback={null}>
            <WhereMap item={item} />
          </Suspense>
          {viewer !== "crew" && (
            <History
              events={events}
              loading={history.isPending}
              error={history.isError}
              retry={() => void history.refetch()}
            />
          )}
        </div>
      </div>
      {visible && <PhotoViewer photos={photos} start={start} close={() => setPhoto(null)} />}
    </article>
  );
}
