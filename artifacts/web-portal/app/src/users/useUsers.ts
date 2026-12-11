import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { OverviewCompany, PropertyRef, UsersOverview } from "./model";

export const USERS_OVERVIEW_KEY = ["admin-users-overview"] as const;

export function useUsersOverview(enabled: boolean) {
  return useQuery<UsersOverview>({
    queryKey: USERS_OVERVIEW_KEY,
    queryFn: ({ signal }) => api<UsersOverview>("/api/admin/users/overview", { signal }),
    enabled,
  });
}

export interface CreateUserInput {
  username: string;
  password: string;
  displayName: string;
  role: string;
  companyId?: string | null;
  hoaCommunityId?: string;
  organizationId?: string;
  communityIds?: string[];
  mustChangePassword?: boolean;
}

export function useCreateUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateUserInput) =>
      api<Record<string, unknown>>("/api/admin/users", { method: "POST", body }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: USERS_OVERVIEW_KEY });
    },
  });
}

export interface PatchUserInput {
  id: string;
  username?: string;
  displayName?: string;
  newPassword?: string;
  companyId?: string | null;
  mustChangePassword?: boolean;
}

export function usePatchUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: PatchUserInput) =>
      api<Record<string, unknown>>(`/api/admin/users/${id}`, { method: "PATCH", body }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: USERS_OVERVIEW_KEY });
    },
  });
}

export function useReplaceUserCommunities() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, communityIds }: { id: string; communityIds: string[] }) =>
      api<{ properties: PropertyRef[] }>(`/api/admin/users/${id}/communities`, {
        method: "PUT",
        body: { communityIds },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: USERS_OVERVIEW_KEY });
    },
  });
}

export function useUpdateUserRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, role, hoaCommunityId, companyId }: {
      id: string;
      role: string;
      hoaCommunityId?: string | null;
      companyId?: string | null;
    }) =>
      api<Record<string, unknown>>(`/api/users/${id}/role`, {
        method: "PUT",
        body: { role, hoaCommunityId, companyId },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: USERS_OVERVIEW_KEY });
    },
  });
}

export function useUpdateUserStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      api<Record<string, unknown>>(`/api/users/${id}/status`, {
        method: "PUT",
        body: { isActive },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: USERS_OVERVIEW_KEY });
    },
  });
}

export function useCreateCompany() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { name: string; kind: "contractor" | "management_company"; confirmNew?: boolean }) =>
      api<OverviewCompany>("/api/admin/companies", { method: "POST", body }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: USERS_OVERVIEW_KEY });
    },
  });
}
