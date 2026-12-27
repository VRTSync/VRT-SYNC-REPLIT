import { useEffect, useRef, useState } from "react";
import { useQuery, useInfiniteQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { Section } from "../../ui/Section";
import { useMe } from "../../session";
import { type HubItem, lanePeople, messageKey, messagesPage, readLane, sendMessage, useHubList } from "../api";
import { itemDate, parseQuery, type ViewerKind } from "../model";
import { uploadFiles } from "../create/send";
import { PhotoViewer } from "../item/PhotoViewer";
import { LaneTabs } from "./LaneTabs";
import { MessageList } from "./MessageList";
import { Composer } from "./Composer";
import { DeleteDialog } from "./DeleteDialog";
import {
  mergeTimeline,
  quote,
  pendingMessage,
  reconcile,
  type Pending,
  type Draft,
  type MessageRow,
  type Quote,
  type TimelinePage,
} from "./messages";
export function Conversation({
  item,
  viewer,
  onViewer,
  toast,
}: {
  item: HubItem;
  viewer: ViewerKind;
  onViewer?: (b: boolean) => void;
  toast: (s: string) => void;
}) {
  const lanes = item.lanes!,
    id = item.id,
    board = viewer === "board",
    staff = viewer === "staff",
    am = viewer === "am";
  const me = useMe().data!.user;
  const [selected, select] = useState(() => (board ? "board" : lanes.find((l) => l.unread)?.key) || "everyone");
  const lane = lanes.find((l) => l.key === selected) || lanes[0],
    active = lane.key,
    key = messageKey(id, active);
  const cache = useQueryClient(),
    [reply, setReply] = useState<Quote | null>(null),
    [pending, setPending] = useState<Pending[]>([]),
    [remove, ask] = useState<MessageRow | null>(null),
    [photo, view] = useState<{ m: MessageRow; n: number } | null>(null);
  const overlay = !!(remove || photo);
  useEffect(() => {
    if (!overlay) return;
    onViewer?.(true);
    return () => onViewer?.(false);
  }, [overlay, onViewer]);
  const info = useHubList(am ? item.communityId : "", parseQuery("")).data?.pages[0];
  const tag =
    am && !!info?.viewer.crewFeatures && !!item.contractor && active === "company:" + item.contractor.companyId;
  // The Everyone directory contains managers, the current contractor and HOA/support.
  const directory = useQuery({
    queryKey: ["synchub", "people", id, "everyone"],
    queryFn: ({ signal }) => lanePeople(id, "everyone", signal),
    enabled: active === "everyone" && viewer !== "pm",
    retry: false,
  });
  const management = (directory.data ?? [])
    .map((p) => p.tag)
    .filter((tag) => tag && !["HOA Admin", "VRTSync Support", "Board", item.contractor?.name].includes(tag));
  const pm =
    viewer === "pm"
      ? me.companyName || lanes.find((l) => l.key.startsWith("company:"))?.label.replace(/ only$/, "")
      : [...new Set(management)].join(", ");
  const who =
    active === "everyone"
      ? `Everyone on this work order: ${pm || "the Property Manager"}, the HOA Admin and Board${item.contractor ? ", " + item.contractor.name : ""}. Not crews.`
      : active === "board"
        ? "The HOA Admin and Board Members, plus VRTSync staff for support."
        : `Only ${lane.label.replace(/ only$/, "")}, plus VRTSync staff for support.`;
  const q = useInfiniteQuery({
    queryKey: key,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => messagesPage(id, active, pageParam, signal),
    getNextPageParam: (last) => last.nextCursor || undefined,
    refetchInterval: 15000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: "always",
    staleTime: 0,
    retry: false,
  });
  const entries = mergeTimeline(
    [...(q.data?.pages || [])]
      .reverse()
      .flatMap((p) => p.messages || [])
      .filter((x) => x.kind === "message" || active === "everyone"),
    [],
  );
  const latest = [...(q.data?.pages[0]?.messages || [])]
    .reverse()
    .find((x) => x.kind === "message" && !x.author.isYou);
  const seen = useRef(new Map<string, string>()),
    last = useRef(new Map<string, number>()),
    requested = useRef(new Set<string>());
  const latestId = latest?.kind === "message" ? latest.id : "";
  useEffect(() => {
    if (selected !== active) {
      select(active);
      setReply(null);
      ask(null);
      view(null);
    }
  }, [active, selected]);
  const [visible, setVisible] = useState(!document.hidden);
  useEffect(() => {
    function focus() {
      if (!document.hidden) void q.refetch();
    }
    function change() {
      setVisible(!document.hidden);
    }
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", change);
    return () => {
      window.removeEventListener("focus", focus);
      document.removeEventListener("visibilitychange", change);
    };
  }, [q.refetch]);
  function refresh(detail = true) {
    for (const k of [["list"], ["needs-you"], ...(detail ? [["item", id]] : [])])
      void cache.invalidateQueries({ queryKey: ["synchub", ...k] });
  }
  useEffect(() => {
    if (!q.data || !visible || q.isError) return;
    // The item view marks all lanes on initial open. Only subsequent visits and arrivals need a lane marker.
    if (!seen.current.has(active) && !requested.current.has(active)) {
      seen.current.set(active, latestId);
      return;
    }
    if (seen.current.get(active) === latestId && !requested.current.has(active)) return;
    const timer = setTimeout(
      () => {
        if (document.hidden) return;
        last.current.set(active, Date.now());
        requested.current.delete(active);
        seen.current.set(active, latestId);
        void readLane(id, active)
          .then(() => {
            cache.setQueryData<HubItem>(
              ["synchub", "item", id],
              (old) =>
                old && { ...old, lanes: old.lanes?.map((l) => (l.key === active ? { ...l, unread: 0 } : l)) },
            );
            refresh(false);
          })
          .catch(() => {
            requested.current.add(active);
            toast("Couldn't mark as read");
          });
      },
      Math.max(0, 10000 - Date.now() + (last.current.get(active) || 0)),
    );
    return () => clearTimeout(timer);
  }, [visible, latestId, active, q.dataUpdatedAt, q.isError]);
  function choose(k: string) {
    if (k === active) return;
    requested.current.add(k);
    setReply(null);
    select(k);
  }
  function saved(m: MessageRow, laneKey = active) {
    const k = messageKey(id, laneKey);
    cache.setQueryData<InfiniteData<TimelinePage>>(k, (old) => {
      if (!old) return old;
      let exists = false;
      const pages = old.pages.map((page) => ({
        ...page,
        messages: page.messages.map((row) => {
          if (row.kind === "message" && row.id === m.id) {
            exists = true;
            return m;
          }
          return row;
        }),
      }));
      if (!exists) pages[0].messages.push(m);
      return { ...old, pages };
    });
    void cache.invalidateQueries({ queryKey: k });
    refresh();
  }
  const sending = useRef(new Set<string>());
  async function transmit(p: Pending) {
    if (sending.current.has(p.clientKey)) return;
    sending.current.add(p.clientKey);
    setPending((old) => old.map((x) => (x.clientKey === p.clientKey ? { ...x, failed: false } : x)));
    try {
      const files = await uploadFiles(p.photos, null, p.urls, () => {});
      const m = await sendMessage(id, {
        lane: p.lane,
        body: p.body,
        clientKey: p.clientKey,
        photos: files.photos,
        mentions: p.mentions.map((x) => x.userId),
        replyToMessageId: p.replyTo?.id,
        crewVisible: p.crewVisible,
      });
      saved(m, p.lane);
      setPending((old) => reconcile(old, p.clientKey, m).filter((x): x is Pending => "clientKey" in x));
    } catch {
      setPending((old) => old.map((x) => (x.clientKey === p.clientKey ? { ...x, failed: true } : x)));
    } finally {
      sending.current.delete(p.clientKey);
    }
  }
  function send(d: Draft) {
    const p = pendingMessage(d);
    setPending((old) => [...old, p]);
    void transmit(p);
  }
  const denied = q.isError && [403, 404].includes((q.error as { status?: number }).status || 0);
  return (
    <Section
      title="Conversation"
      tone="teal"
      icon="inbox"
      flush
      count={lanes.reduce((s, l) => s + l.unread, 0)}
      className="cv"
      data-testid="conversation"
    >
      <LaneTabs lanes={lanes} active={active} choose={choose} who={who} />
      {q.isError && (
        <button className="linkbtn" data-testid="retry-lane" onClick={() => void q.refetch()}>
          Couldn't load messages. Try again
        </button>
      )}
      {q.isPending && <div className="cv-empty">Loading messages…</div>}
      {!denied && q.data && (
        <MessageList
          key={active}
          entries={entries}
          pending={pending.filter((p) => p.lane === active)}
          label={lane.label}
          who={who}
          actions={{
            staff,
            locked: item.locked,
            reply: (m) => setReply(quote(m)),
            remove: ask,
            saved,
            open: (m, n) => view({ m, n }),
          }}
          earlier={
            q.hasNextPage
              ? async () => {
                  const result = await q.fetchNextPage();
                  return !result.isError;
                }
              : undefined
          }
          loading={q.isFetchingNextPage}
          toast={toast}
          retry={transmit}
          discard={(p) => setPending((old) => old.filter((x) => x !== p))}
        />
      )}
      {!denied &&
        (lane.canWrite ? (
          <>
            {item.locked && (
              <div className="cv-lock">
                {item.completion
                  ? "Completed " + itemDate(item.completion.on || item.completion.at)
                  : item.status.label}
                . You can still write and reply, but messages can't be edited or deleted now.
              </div>
            )}
            <Composer
              key={active}
              id={id}
              lane={lane}
              staff={staff}
              tag={tag}
              reply={active === selected ? reply : null}
              cancel={() => setReply(null)}
              send={send}
            />
          </>
        ) : (
          <div className="cv-readonly">
            {board && active === "everyone" ? (
              <>
                Board Members write in Board only.{" "}
                <button className="linkbtn" data-testid="go-board" onClick={() => choose("board")}>
                  Go to Board only
                </button>
              </>
            ) : staff && active !== "everyone" ? (
              "Staff read this lane for support. Post in Everyone as VRTSync Support."
            ) : (
              "This conversation is read-only."
            )}
          </div>
        ))}
      {photo && (
        <PhotoViewer
          photos={photo.m.photos.map((f) => ({
            ...f,
            at: photo.m.at,
            by: photo.m.author.name,
            kind: "message_photo",
          }))}
          start={photo.n}
          close={() => view(null)}
        />
      )}
      {remove && (
        <DeleteDialog
          message={remove}
          name={staff ? "VRTSync Support" : me.displayName || me.username}
          close={() => ask(null)}
          saved={saved}
        />
      )}
    </Section>
  );
}
