import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

export interface MeUser {
  id: string;
  role: string;
  displayName: string | null;
  username: string;
  companyName?: string | null;
  hoaCommunityId?: string | null;
  avatarUrl?: string | null;
  createdAt?: string;
}
export interface CommunityRef { id: string; name: string; organizationId?: string | null }
export interface Me {
  user: MeUser;
  communities: CommunityRef[];
  defaultCommunityId: string | null;
}

export const ME_KEY = ["me"] as const;

export function useMe() {
  return useQuery({ queryKey: ME_KEY, queryFn: ({ signal }) => api<Me>("/api/auth/me", { signal }) });
}

export const WEB_BASE: Record<string, string> = {
  admin: "/web/admin",
  property_manager: "/web/pm",
  hoa_admin: "/web/hoa",
  hoa_member: "/web/hoa",
  contractor_manager: "/web/contractor",
  contractor: "/web/contractor",
};

export function webBase(role: string): string {
  return WEB_BASE[role] ?? "/web";
}
export const isStaff = (role: string) => role === "admin";
export const isHoa = (role: string) => role === "hoa_admin" || role === "hoa_member";

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return ((parts[0][0] || "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}
