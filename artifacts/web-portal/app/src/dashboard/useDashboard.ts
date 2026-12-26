import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import type {
  DashboardPropertiesResponse,
  DashboardResponse,
  MapLayerMeta,
} from "./types";

export function useDashboard(userId: string | null, communityId: string | null, enabled: boolean) {
  const path = communityId
    ? `/api/app/dashboard?communityId=${encodeURIComponent(communityId)}`
    : "/api/app/dashboard";
  return useQuery({
    queryKey: ["app-dashboard", userId, communityId ?? "all"],
    queryFn: ({ signal }) => api<DashboardResponse>(path, { signal }),
    enabled: enabled && !!userId,
    refetchOnMount: "always",
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  });
}

export function useDashboardProperties(userId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ["app-dashboard-properties", userId],
    queryFn: ({ signal }) => api<DashboardPropertiesResponse>("/api/app/dashboard/properties", { signal }),
    enabled: enabled && !!userId,
    refetchOnMount: "always",
    staleTime: 5 * 60_000,
  });
}

export function useMapConfig(enabled: boolean) {
  return useQuery({
    queryKey: ["app-config-map"],
    queryFn: async ({ signal }): Promise<{ mapboxToken: string }> => {
      try {
        const res = await fetch("/app-config/map", {
          credentials: "include",
          headers: { Accept: "application/json" },
          signal,
        });
        if (!res.ok) return { mapboxToken: "" };
        const data = (await res.json()) as { mapboxToken?: string };
        return { mapboxToken: typeof data.mapboxToken === "string" ? data.mapboxToken : "" };
      } catch (err) {
        if ((err as Error)?.name === "AbortError") throw err;
        return { mapboxToken: "" };
      }
    },
    enabled,
    staleTime: Infinity,
    retry: false,
  });
}

export function usePropertyMapLayers(communityId: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ["map-layers", communityId],
    queryFn: ({ signal }) =>
      api<MapLayerMeta[]>(
        `/api/map-layers?communityId=${encodeURIComponent(communityId!)}`,
        { signal },
      ),
    enabled: enabled && !!communityId,
    staleTime: 5 * 60_000,
  });
}
