import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, errorMessage } from "../api";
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

export interface CompanyConflictMatch {
  id: string;
  name: string;
}

export function parseCompanyConflict(err: unknown): {
  message: string;
  matches: CompanyConflictMatch[];
  canCreateAnyway: boolean;
} {
  if (err instanceof ApiError && err.status === 409 && err.data && typeof err.data === "object") {
    const d = err.data as { error?: string; matches?: CompanyConflictMatch[]; existing?: CompanyConflictMatch };
    const matches = Array.isArray(d.matches)
      ? d.matches
      : d.existing
      ? [d.existing]
      : [];
    const message = d.error ?? "A similar company already exists.";
    return {
      message,
      matches,
      canCreateAnyway: message === "Similar companies exist",
    };
  }
  return {
    message: errorMessage(err, "Could not save company."),
    matches: [],
    canCreateAnyway: false,
  };
}

export function useCreateCompany() {
  const qc = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const [matches, setMatches] = useState<CompanyConflictMatch[]>([]);
  const [canCreateAnyway, setCanCreateAnyway] = useState(false);

  const mutation = useMutation({
    mutationFn: (body: { name: string; kind: "contractor" | "management_company"; confirmNew?: boolean }) =>
      api<OverviewCompany>("/api/admin/companies", { method: "POST", body }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: USERS_OVERVIEW_KEY });
    },
  });

  const resetConflict = () => {
    setFormError(null);
    setMatches([]);
    setCanCreateAnyway(false);
  };

  const submit = async (
    name: string,
    kind: "contractor" | "management_company",
    confirmNew = false,
  ): Promise<OverviewCompany | null> => {
    setFormError(null);
    const trimmed = name.trim();
    if (!trimmed) {
      setFormError("Enter a company name.");
      return null;
    }
    try {
      const created = await mutation.mutateAsync({ name: trimmed, kind, confirmNew });
      resetConflict();
      return created;
    } catch (err) {
      const parsed = parseCompanyConflict(err);
      setFormError(parsed.message);
      setMatches(parsed.matches);
      setCanCreateAnyway(parsed.canCreateAnyway);
      return null;
    }
  };

  return {
    ...mutation,
    formError,
    matches,
    canCreateAnyway,
    resetConflict,
    submit,
  };
}

export function usePatchCompany() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; name?: string; isActive?: boolean; crewFeatures?: boolean }) =>
      api<OverviewCompany>(`/api/admin/companies/${id}`, { method: "PATCH", body }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: USERS_OVERVIEW_KEY });
    },
  });
}
