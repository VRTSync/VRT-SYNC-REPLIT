import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { useMe } from "../session";
import type { DashboardProperty } from "../dashboard/types";
export const stages = { live: "Live", setup: "Onboarding", paused: "Paused" };
export const labels = {
  details: "Property details",
  map: "Map",
  contractor: "Contractor",
  contract: "Contract and services",
  people: "People",
  documents: "Documents",
  first_sign_in: "First sign-in",
  live: "Go live",
};
export type Step = keyof typeof labels;
export const order = Object.keys(labels) as Step[];
export const icons = {
  details: "building",
  map: "map",
  contractor: "briefcase",
  contract: "file",
  people: "users",
  documents: "upload",
  first_sign_in: "user",
  live: "check",
} as const;
export type Row = {
  id: string;
  name: string;
  city: string | null;
  managementCompany: string | null;
  managementCompanyId: string | null;
  selfManaged: boolean;
  stage: keyof typeof stages;
  bounds: DashboardProperty["bounds"];
  problemCount: number;
  worstColor: string | null;
  stepsDone: number;
  openWorkOrders: number;
  servicesDone: number;
  servicesCounted: number;
  mappedItems: number;
  people: number;
  lastActiveAt: string | null;
};
type Contract = {
  id: string;
  title: string;
  startDate: string;
  endDate: string;
  contractor: boolean;
  companyName: string | null;
  contractorCompanyId: string | null;
  services: number;
  hasPdf: boolean;
};
type Progress = {
  stepsDone: number;
  next: Step;
  why: string;
  stalled: boolean;
  steps: Record<
    Exclude<Step, "live">,
    { state: "none" | "started" | "done" }
  > & {
    map: {
      layers: {
        key: string;
        name: string;
        items: number;
        notNeeded: boolean;
      }[];
      missingDetails: number;
    };
    contractor: { company: boolean; accountManager: boolean };
    contract: { contracts: Contract[] };
    documents: { files: number };
  };
};
export type Detail = Row &
  Progress & {
    address: string | null;
    description: string | null;
    approvalLimitCents: number;
    boardMemberLimit: number;
    profile: {
      crmUrl: string | null;
      liveAt: string | null;
      layersNotNeeded: string[];
    };
    mainContacts: {
      id: string;
      displayName: string;
      username: string;
      companyId: string | null;
      role: string;
      lastActiveAt: string | null;
      contractor: boolean;
    }[];
  };
export type Problem = {
  id: string;
  target: "support" | "schedule" | "people" | "contract" | "work_order";
  color: string;
  text: string;
};
export type Home = {
  counts: {
    setup: number;
    attention: number;
    live: number;
    people: number;
    paused: number;
  };
  onboarding: (Progress & { community: Row })[];
  attention: { community: Row; problems: Problem[] }[];
};
export const detailUrl = (id: string) =>
  "/app/communities/" + encodeURIComponent(id);
export const setupUrl = (id: string) =>
  "/communities/" + encodeURIComponent(id) + "/onboarding";
export const subtitle = (r: Row) =>
  [r.city, r.selfManaged ? "Self managed" : r.managementCompany]
    .filter(Boolean)
    .join(" · ");
export const date = (v: string | null) =>
  v
    ? new Date(v).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "No record yet";
export const endpoint = "/api/staff/communities";
export function useStaff<T>(path: string) {
  const me = useMe();
  return useQuery({
    queryKey: ["staff", me.data?.user.id, path],
    queryFn: ({ signal }) => api<T>("/api/staff/" + path, { signal }),
    staleTime: 0,
    refetchInterval: path === "home" ? 60_000 : false,
    retry: false,
    refetchOnWindowFocus: true,
  });
}
