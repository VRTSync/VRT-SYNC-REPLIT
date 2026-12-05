import { useQuery } from "@tanstack/react-query";
import { api, ApiError } from "../api";
import type { ScheduleContract, ScheduleResponse } from "../schedule/api";

export interface ContractDetails {
  id: string;
  communityId: string;
  contractType: string;
  startDate: string;
  endDate: string;
  contractorCompanyId: string | null;
  pdfObjectKey: string | null;
}
export interface ContractRow {
  id: string;
  communityId: string;
  contractType: string;
  startDate: string;
  endDate: string;
  contractorCompanyId: string | null;
}
export interface Company { id: string; name: string }

export const d10 = (s: string | null | undefined) => (s ?? "").slice(0, 10);

export const contractKey = (id: string) => ["contract", id] as const;
export const contractScheduleKey = (id: string) => ["contract-schedule", id] as const;
export const contractsKey = (communityId: string) => ["contracts", communityId] as const;
export const companiesKey = ["contractor-companies"] as const;

export function getContract(id: string, signal?: AbortSignal) {
  return api<ContractDetails>("/api/contracts/" + encodeURIComponent(id), { signal });
}

export async function getContractSchedule(id: string, signal?: AbortSignal): Promise<ScheduleContract> {
  const res = await api<ScheduleResponse>("/api/contracts/" + encodeURIComponent(id) + "/schedule", { signal });
  const sc = res?.contracts?.find((c) => c.id === id) ?? res?.contracts?.[0];
  if (!sc) throw new ApiError(404, "This contract was not found.");
  return sc;
}

export function useCommunityContracts(communityId: string, enabled = true) {
  return useQuery({
    queryKey: contractsKey(communityId),
    enabled,
    queryFn: async ({ signal }) => {
      const rows = await api<ContractRow[]>("/api/contracts?communityId=" + encodeURIComponent(communityId), { signal });
      return rows.filter((c) => c.communityId === communityId).sort((a, b) => d10(b.endDate).localeCompare(d10(a.endDate)) || d10(b.startDate).localeCompare(d10(a.startDate)));
    },
  });
}

export function useContractorCompanies(enabled = true) {
  return useQuery({
    queryKey: companiesKey,
    enabled,
    queryFn: async ({ signal }) => {
      const rows = await api<Company[]>("/api/admin/companies?kind=contractor", { signal });
      return [...rows].sort((a, b) => a.name.localeCompare(b.name));
    },
  });
}

/** Upload, PUT, confirm. No communityId, so the object stays private to staff (as the /web page does). */
export async function uploadPdf(file: File): Promise<string> {
  const { uploadURL } = await api<{ uploadURL: string }>("/api/objects/upload", { method: "POST" });
  let put: Response;
  try {
    put = await fetch(uploadURL, { method: "PUT", body: file, headers: { "Content-Type": "application/pdf" } });
  } catch {
    throw new ApiError(0, "Upload failed. Check your connection and try again.");
  }
  if (!put.ok) throw new ApiError(put.status, "Upload failed (" + put.status + ")");
  const { objectPath } = await api<{ objectPath: string }>("/api/objects/confirm", { method: "POST", body: { uploadURL } });
  if (!objectPath) throw new ApiError(500, "Upload could not be confirmed.");
  return objectPath;
}

export function openInNewTab(url: string) {
  const w = window.open(url, "_blank", "noopener");
  return w;
}

/** Opens a blank tab synchronously (so popup blockers allow it), then points it at the PDF. */
export async function openContractPdf(contractId: string) {
  const w = window.open("about:blank", "_blank");
  try {
    const c = await getContract(contractId);
    if (!c.pdfObjectKey) throw new ApiError(404, "This contract has no PDF.");
    if (w) { w.opener = null; w.location.href = c.pdfObjectKey; }
    else window.open(c.pdfObjectKey, "_blank", "noopener");
  } catch (err) {
    w?.close();
    throw err;
  }
}

export function statusOf(c: { startDate: string; endDate: string }, today: string): "current" | "upcoming" | "ended" {
  const s = d10(c.startDate), e = d10(c.endDate);
  if (today < s) return "upcoming";
  if (today > e) return "ended";
  return "current";
}
