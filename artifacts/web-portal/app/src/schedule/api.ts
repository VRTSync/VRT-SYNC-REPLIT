import { api, ApiError } from "../api";

/** Error from the photo claim step (the completion itself refused the photo). */
export class ClaimError extends ApiError {}

/* Response types copied from api-server scheduleStorage.ts / scheduleDates.ts (SC1). */
export type { WorkCategory as Category } from "@workspace/layer-colors";
import type { WorkCategory as Category } from "@workspace/layer-colors";
export type Kind = "counted" | "repeating" | "as_needed" | "on_request";
export type WindowState = "done" | "upcoming" | "open" | "overdue" | "in_season" | "past";

export interface Completion {
  id: string;
  completedOn: string;
  completedBy: { id: string; name: string };
  note: string | null;
  photoCount: number;
  canUndo: boolean;
}
export interface ScheduleWindow {
  id: string;
  seq: number;
  startDate: string;
  endDate: string;
  state: WindowState;
  completion: Completion | null;
}
export interface ScheduleService {
  id: string;
  name: string;
  description: string | null;
  category: Category | string;
  kind: Kind | string;
  includedText: string | null;
  cadenceText: string | null;
  photoRequired: boolean;
  covers?: string[];
  windows: ScheduleWindow[];
}
export interface Rate { label: string; amountCents: number; unit: string; note: string | null }
export interface ScheduleSummary {
  countedTotal: number;
  done: number;
  open: number;
  overdue: number;
  nextWindow: { serviceName: string; startDate: string } | null;
}
export interface ScheduleContract {
  id: string;
  title: string;
  startDate: string;
  endDate: string;
  company: { id: string; name: string } | null;
  hasPdf: boolean;
  summary: ScheduleSummary;
  services: ScheduleService[];
  rates?: Rate[];
  canComplete: boolean;
  canEdit: boolean;
}
export interface ScheduleResponse { today: string; contracts: ScheduleContract[] }
export interface Photo { id: string; url: string }

export const scheduleKey = (communityId: string) => ["schedule", communityId] as const;
export const photosKey = (completionId: string) => ["schedule-photos", completionId] as const;

export function getSchedule(communityId: string, signal?: AbortSignal) {
  return api<ScheduleResponse>("/api/communities/" + encodeURIComponent(communityId) + "/schedule", { signal });
}

export type CompleteResult =
  | { kind: "done"; completion: Completion; window: { id: string; state: string } }
  | { kind: "conflict"; error: string; completion: Completion };

/** Separate from api() so the 409 body (with the existing completion) is preserved. */
export async function completeWindow(
  windowId: string,
  body: { completedOn: string; note: string | null; photos?: { uploadURL: string; idempotencyKey: string }[] },
): Promise<CompleteResult> {
  let res: Response;
  try {
    res = await fetch("/api/schedule/windows/" + encodeURIComponent(windowId) + "/complete", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "Network error. Check your connection and try again.");
  }
  if (res.status === 401) {
    window.location.assign("/web/login");
    throw new ApiError(401, "Signed out");
  }
  let data: Record<string, unknown> | null = null;
  try { data = (await res.json()) as Record<string, unknown>; } catch { data = null; }
  if (res.status === 409 && data && data.completion) {
    return { kind: "conflict", error: String(data.error ?? "Already marked done."), completion: data.completion as Completion };
  }
  if (res.status === 400 && data?.code === "PHOTO_REQUIRED") {
    throw new ApiError(400, String(data.error ?? "This service needs at least one photo."));
  }
  if (!res.ok) {
    const msg = data && (data.error || data.message);
    throw new ApiError(res.status, (msg as string) || "Request failed (" + res.status + ")");
  }
  return { kind: "done", completion: data!.completion as Completion, window: data!.window as { id: string; state: string } };
}

export function undoCompletion(completionId: string) {
  return api<ScheduleWindow>("/api/schedule/completions/" + encodeURIComponent(completionId) + "/undo", { method: "POST" });
}

export function listPhotos(completionId: string, signal?: AbortSignal) {
  return api<Photo[]>("/api/schedule/completions/" + encodeURIComponent(completionId) + "/photos", { signal });
}

export interface PendingPhoto { key: string; file: File }

export function newPending(files: File[]): PendingPhoto[] {
  return files.map((file) => ({ key: crypto.randomUUID(), file }));
}

export async function uploadToStorage(file: File): Promise<string> {
  const { uploadURL } = await api<{ uploadURL: string }>("/api/objects/upload", { method: "POST" });
  const put = await fetch(uploadURL, { method: "PUT", body: file, headers: { "Content-Type": file.type || "application/octet-stream" } });
  if (!put.ok) throw new ApiError(put.status, "Upload failed (" + put.status + ")");
  return uploadURL;
}

async function uploadOne(completionId: string, p: PendingPhoto) {
  const uploadURL = await uploadToStorage(p.file);
  try {
    await api("/api/schedule/completions/" + encodeURIComponent(completionId) + "/photos", {
      method: "POST",
      body: { uploadURL, idempotencyKey: p.key },
    });
  } catch (err) {
    if (err instanceof ApiError) throw new ClaimError(err.status, err.message);
    throw err;
  }
}

export interface UploadOutcome {
  failed: { item: PendingPhoto; message: string }[];
  /** Set when the completion can no longer take photos (undone 409, archived/missing 404, forbidden 403). */
  terminal: ApiError | null;
}

/** Sequential: signed URL, PUT, claim. Failed items keep their keys for retry. Stops on terminal errors. */
export async function uploadPhotos(completionId: string, items: PendingPhoto[], onProgress?: (i: number, n: number) => void): Promise<UploadOutcome> {
  const failed: UploadOutcome["failed"] = [];
  for (let i = 0; i < items.length; i++) {
    onProgress?.(i + 1, items.length);
    try {
      await uploadOne(completionId, items[i]);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Upload failed";
      if (err instanceof ClaimError && (err.status === 409 || err.status === 404 || err.status === 403)) {
        for (let j = i; j < items.length; j++) failed.push({ item: items[j], message });
        return { failed, terminal: err };
      }
      failed.push({ item: items[i], message });
    }
  }
  return { failed, terminal: null };
}

/** Page-lifetime store of photos that failed to attach, keyed by completion id. */
export type RetryStore = Map<string, PendingPhoto[]>;
