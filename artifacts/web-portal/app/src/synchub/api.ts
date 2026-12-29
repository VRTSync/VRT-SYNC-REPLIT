import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { resolveFilter, type Filter, type ListQuery } from "./model";

export interface HubCounts { needs_me: number; open: number; late: number; unread: number; done: number }
export interface HubRow {
  id: string;
  number: number;
  type: string;
  category: string;
  title: string;
  safety: boolean;
  createdAt: string;
  status: { key: string; label: string; tone: string; detail: string | null };
  waitingOn: { label: string; tone: string };
  needsMe: { needs: boolean; reason: string | null; todo?: string | null };
  communityId?: string;
  communityName?: string;
  /** Whole days past the planned date, or 0. */
  daysLate: number;
  /** Whole days with the same person, or 0. */
  daysWaiting: number;
  locationText: string | null;
  photoCount: number;
  /** The first photo, for the phone list. */
  photoId?: string | null;
  /** Last activity. */
  updatedAt: string;
  unread: number;
  reopened: boolean;
}
export interface HubProperty { id: string; name: string; total: number; needsMe: number; late: number; items: HubRow[] }
export interface HubListResponse {
  /** Null on the list across all properties. */
  community: { id: string; name: string; approvalLimitCents:number } | null;
  viewer: { kind: string; canCreate: boolean; crewFeatures: boolean | null; crewFeaturesRequestedAt: string | null };
  counts: HubCounts;
  items: HubRow[];
  nextCursor: string | null;
  /** Only on the list across all properties: up to three work orders each, most urgent first. */
  properties?: HubProperty[];
  crewFeaturesOff?: boolean;
}
export interface NeedsYouResponse {
  total: number;
  communities: { id: string; name: string; count: number; safety: number }[];
}

/** One loaded page, with the question it answers: old rows stay up while a new choice loads. */
export interface HubPage extends HubListResponse { query: ListQuery; filter: Filter }

/** Stands in for a property id on the list across all of them. */
export const ALL = "all";
export const listKey = (communityId: string, q: ListQuery) =>
  ["synchub", "list", communityId, q.filter, q.finished, q.category, q.kind, q.sort, q.q] as const;

export function getItems(communityId: string, q: ListQuery, cursor: string | null, signal?: AbortSignal) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...q, cursor })) if (v) p.set(k, v);
  const search = p.toString();
  return api<HubListResponse>((communityId === ALL ? "/api/synchub/items" : "/api/synchub/communities/" + encodeURIComponent(communityId) + "/items") + (search ? "?" + search : ""), { signal });
}

export function useHubList(communityId: string, query: ListQuery) {
  return useInfiniteQuery({
    enabled: !!communityId,
    queryKey: listKey(communityId, query),
    queryFn: async ({ pageParam, signal }): Promise<HubPage> => {
      // Later pages ask for the filter the first page landed on, so the default can't change part-way.
      const data = await getItems(communityId, { ...query, filter: pageParam?.filter ?? query.filter }, pageParam?.cursor ?? null, signal);
      return { ...data, query, filter: pageParam?.filter ?? resolveFilter(query.filter, data.counts) };
    },
    initialPageParam: null as { cursor: string; filter: Filter } | null,
    getNextPageParam: (last) => (last.nextCursor ? { cursor: last.nextCursor, filter: last.filter } : null),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
    refetchInterval: 60_000,
  });
}

/** Totals of what waits on the signed-in person, shared by the sidebar badge and the property picker. */
export function useNeedsYou(enabled: boolean) {
  return useQuery({
    queryKey: ["synchub", "needs-you"],
    queryFn: ({ signal }) => api<NeedsYouResponse>("/api/synchub/needs-you", { signal }),
    enabled,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  });
}

export interface HubEvent {
  at: string;
  text: string;
  group: string;
  tone: string;
}
export interface HubPhoto {
  fileId: string;
  kind: string;
  by: string | null;
  at: string;
}
type Pdf = { fileId: string; name: string | null } | null;
export interface HubItem extends Omit<
  HubRow,
  "locationText" | "photoCount" | "updatedAt" | "unread" | "reopened" | "needsMe"
> {
  needsMe: { needs: boolean; reason?: string };
  communityId: string;
  communityName: string;
  description: string | null;
  asset?: { id: string; name: string } | null;
  place?: { items: { id: string; name: string }[]; whole: boolean } | null;
  location: { lat: number | null; lng: number | null; text: string | null };
  requireCompletionPhoto: boolean;
  createdBy: { name: string; roleLabel: string; side: string };
  contractor: { companyId: string; name: string } | null;
  crew: { label: string; isYou: boolean } | null;
  plannedDate: string | null;
  /** When VRTSync last reminded whoever has it now. */
  remindedAt: string | null;
  completion: {
    on: string | null;
    at: string;
    by: string | null;
    note: string | null;
    photoCount: number;
    invoicePdf?: Pdf;
    reopenUntil: string | null;
  } | null;
  reopen: { count: number; at: string; by: string | null; reason: string; note: string | null } | null;
  finish: {
    kind: string;
    at: string;
    by: string | null;
    reason: string | null;
    note: string | null;
    vendor: string | null;
    pdf?: Pdf;
  } | null;
  former: { removedAt: string; toCompany: string | null; reason: string | null } | null;
  rerouteBanner: { eventId: string; text: string } | null;
  photos: HubPhoto[];
  actions: { key: string; label: string; style: "primary" | "secondary" | "danger" | "menu" }[];
  canAddItemPhotos: boolean;
  followUpOf: { id: string; number: number } | null;
  version: number | null;
  instructions?: { body: string; at: string; author: string; photos: { fileId: string }[] }[];
  price?: {
    cents: number;
    round: number;
    sentAt: string;
    overLimit: boolean;
    limitCents: number;
    quotePdf: Pdf;
    /** What one tap agrees to. The server builds and saves these words, so they are only shown here. */
    statements?: Record<"approve" | "decline" | "recommendApprove" | "recommendDecline" | "recommendNone", string>;
  } | null;
  screening?: { rec: string; note: string | null; by: string | null; at: string } | null;
  approval?: { at: string; by: string | null; note: string | null; byOverride: boolean } | null;
  override?: { state: string; confirmForYou: boolean } | null;
  locked: boolean;
  lanes?: { key: string; label: string; canWrite: boolean; unread: number }[];
}
const itemPath = (id: string) => "/api/synchub/items/" + encodeURIComponent(id);
export const filePath = (id: string) => "/api/synchub/files/" + encodeURIComponent(id);
export const getItem = (id: string, signal?: AbortSignal) => api<HubItem>(itemPath(id), { signal });
export const getHistory = (id: string, signal?: AbortSignal) =>
  api<{ events: HubEvent[] }>(itemPath(id) + "/history", { signal });
const post = (id: string, path: string, body: unknown) => api(itemPath(id) + "/" + path, { method: "POST", body });
export const markRead = (id: string) => post(id, "read", { laneKey: "all" });
export const markUnread = (id: string) => post(id, "unread", {});
export const bannerSeen = (id: string, eventId: string) => post(id, "banner-seen", { eventId });
export const addItemPhotos = (
  id: string,
  version: number,
  photos: { uploadURL: string; idempotencyKey: string }[],
) => post(id, "photos", { version, photos });

export interface RouteOption {
  companyId: string;
  name: string;
  holdsCategory: boolean;
  extraContractorReason: string | null;
}
const communityPath = (id: string) => "/api/synchub/communities/" + encodeURIComponent(id);
export const getRouteOptions = (id: string, category: string, signal?: AbortSignal) =>
  api<{ options: RouteOption[] }>(communityPath(id) + "/route-options?category=" + encodeURIComponent(category), {
    signal,
  });
export const createItem = (id: string, body: unknown) =>
  api<HubItem>(communityPath(id) + "/items", { method: "POST", body });

const change = (path: string) => (id: string, body: unknown) =>
  api<HubItem>(itemPath(id) + "/" + path, { method: "POST", body });
export const changes = {
  route: change("route"),
  reroute: change("reroute"),
  not_ours: (id: string, body: unknown) => post(id, "not-ours", body),
  handled_outside: change("handled-outside"),
  acknowledge: change("acknowledge"),
  plan: change("plan"),
  assign_crew: change("crew"),
  send_price: change("price"),
  screen: change("screen"),
  approve: change("approve"),
  decline: change("decline"),
  override: change("override"),
  crew_done: change("crew-done"),
  complete: change("complete"),
  reopen: change("reopen"),
  cancel: change("cancel"),
};
export type ActionKey = keyof typeof changes;
export interface PendingOverride {
  overrideId: string;
  itemId: string;
  number: number;
  title: string;
  community: string;
  priceCents: number;
  action: string;
  staffName: string;
  authorizedVia: string;
  authorizedAt: string;
  reason: string;
  proofFileId: string | null;
}
export const pendingOverrides = ({ signal }: { signal: AbortSignal }) =>
  api<{ overrides: PendingOverride[] }>("/api/synchub/overrides/pending", { signal });
export const answerOverride = (id: string, body: unknown) =>
  api("/api/synchub/overrides/" + encodeURIComponent(id) + "/answer", { method: "POST", body });
export const requestCrew = () => api<{requestedAt:string}>("/api/synchub/crew-features/request", { method: "POST", body: {} });
type Person = { id: string; displayName: string; role: string; isActive: boolean; hoaCommunityId: string | null };
export const getCrew = (id: string) =>
  api<Pick<Person, "id" | "displayName">[]>("/api/communities/" + encodeURIComponent(id) + "/crew");
export async function authorizers(id: string, over: boolean) {
  const role = over ? "hoa_admin" : "property_manager";
  const [people, members] = await Promise.all([
    api<Person[]>("/api/users?role=" + role),
    over ? [] : api<{ userId: string; role: string }[]>("/api/communities/" + encodeURIComponent(id) + "/members"),
  ]);
  return people.filter(
    (u) =>
      u.isActive &&
      u.role === role &&
      (over ? u.hoaCommunityId === id : members.some((m) => m.userId === u.id && m.role === role)),
  );
}
export async function included(id: string, signal: AbortSignal) {
  let before: string | null = null;
  do {
    const page: { messages: { body?: string | null }[]; nextCursor: string | null } = await api(
      itemPath(id) + "/messages?lane=everyone" + (before ? "&before=" + encodeURIComponent(before) : ""),
      { signal },
    );
    const found = page.messages.reverse().find((m) => m.body?.startsWith("What's included: "));
    if (found) return found.body!;
    before = page.nextCursor;
  } while (before);
  return null;
}

import type { Person as MentionPerson, MessageRow, TimelinePage } from "./conversation/messages";
export const messageKey = (id: string, lane: string) => ["synchub", "messages", id, lane] as const;
export const messagesPage = (id: string, lane: string, before: string | null, signal: AbortSignal) =>
  api<TimelinePage>(itemPath(id) + "/messages?" + new URLSearchParams({ lane, ...(before ? { before } : {}) }), {
    signal,
  });
export const lanePeople = (id: string, lane: string, signal: AbortSignal) =>
  api<MentionPerson[]>(itemPath(id) + "/lanes/" + encodeURIComponent(lane) + "/people", { signal });
export const readLane = (id: string, laneKey: string) => post(id, "read", { laneKey });
export const sendMessage = (id: string, body: unknown) =>
  api<MessageRow>(itemPath(id) + "/messages", { method: "POST", body });
const messagePath = (id: string) => "/api/synchub/messages/" + encodeURIComponent(id);
export const editMessage = (id: string, body: string) =>
  api<MessageRow>(messagePath(id), { method: "PATCH", body: { body } });
export const deleteMessage = (id: string, reason?: string) =>
  api<MessageRow>(messagePath(id), { method: "DELETE", body: { reason } });
