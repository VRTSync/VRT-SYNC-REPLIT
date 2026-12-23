import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { resolveFilter, type Filter, type ListQuery } from "./model";

export interface HubCounts { needs_me: number; open: number; unread: number; done: number }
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
  needsMe: { needs: boolean; reason: string | null };
  locationText: string | null;
  photoCount: number;
  /** Last activity. */
  updatedAt: string;
  unread: number;
  reopened: boolean;
}
export interface HubListResponse {
  community: { id: string; name: string };
  viewer: { kind: string; canCreate: boolean; crewFeatures: boolean | null; crewFeaturesRequestedAt: string | null };
  counts: HubCounts;
  items: HubRow[];
  nextCursor: string | null;
  crewFeaturesOff?: boolean;
}
export interface NeedsYouResponse {
  total: number;
  communities: { id: string; name: string; count: number; safety: number }[];
}

/** One loaded page, with the question it answers: old rows stay up while a new choice loads. */
export interface HubPage extends HubListResponse { query: ListQuery; filter: Filter }

export const listKey = (communityId: string, q: ListQuery) =>
  ["synchub", "list", communityId, q.filter, q.finished, q.category, q.kind, q.sort, q.q] as const;

export function getItems(communityId: string, q: ListQuery, cursor: string | null, signal?: AbortSignal) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...q, cursor })) if (v) p.set(k, v);
  const search = p.toString();
  return api<HubListResponse>("/api/synchub/communities/" + encodeURIComponent(communityId) + "/items" + (search ? "?" + search : ""), { signal });
}

export function useHubList(communityId: string, query: ListQuery) {
  return useInfiniteQuery({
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
