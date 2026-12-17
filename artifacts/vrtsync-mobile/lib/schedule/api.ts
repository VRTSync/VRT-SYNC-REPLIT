import { apiRequest } from '@/lib/query-client';

export type Category = 'landscape' | 'irrigation' | 'tree' | 'snow';
export type Kind = 'counted' | 'repeating' | 'as_needed' | 'on_request';
export type WindowState = 'done' | 'upcoming' | 'open' | 'overdue' | 'in_season' | 'past';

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
  windows: ScheduleWindow[];
}

export interface Rate {
  label: string;
  amountCents: number;
  unit: string;
  note: string | null;
}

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

export interface ScheduleResponse {
  today: string;
  contracts: ScheduleContract[];
}

export interface Photo {
  id: string;
  url: string;
}

export interface CompleteWindowPhotoInput {
  uploadURL: string;
  idempotencyKey: string;
}

export interface CompleteWindowBody {
  completedOn: string;
  note: string | null;
  photos?: CompleteWindowPhotoInput[];
}

export type CompleteResult =
  | { kind: 'done'; completion: Completion; window: { id: string; state: string } }
  | { kind: 'conflict'; error: string; completion: Completion };

export class ScheduleApiError extends Error {
  status: number;
  code?: string;
  data?: Record<string, unknown> | null;

  constructor(status: number, message: string, code?: string, data?: Record<string, unknown> | null) {
    super(message);
    this.name = 'ScheduleApiError';
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

export function parseApiRequestError(err: unknown): ScheduleApiError {
  if (err instanceof ScheduleApiError) return err;
  const raw = err instanceof Error ? err.message : String(err ?? 'Request failed');
  const match = raw.match(/^(\d{3}):\s*([\s\S]*)$/);
  if (!match) {
    return new ScheduleApiError(0, raw || 'Network error. Check your connection and try again.');
  }
  const status = parseInt(match[1], 10);
  const bodyText = match[2]?.trim() ?? '';
  let data: Record<string, unknown> | null = null;
  try {
    const parsed = JSON.parse(bodyText);
    if (parsed && typeof parsed === 'object') {
      data = parsed as Record<string, unknown>;
    }
  } catch {
    data = null;
  }
  const msg =
    (typeof data?.error === 'string' && data.error) ||
    (typeof data?.message === 'string' && data.message) ||
    (bodyText && bodyText.length < 300 ? bodyText : `Request failed (${status})`);
  const code = typeof data?.code === 'string' ? data.code : undefined;
  return new ScheduleApiError(status, msg, code, data);
}

export const scheduleKey = (communityId: string) => ['schedule', communityId] as const;
export const photosKey = (completionId: string) => ['schedule-photos', completionId] as const;

export async function getSchedule(communityId: string, signal?: AbortSignal): Promise<ScheduleResponse> {
  try {
    const res = await apiRequest(
      'GET',
      `/api/communities/${encodeURIComponent(communityId)}/schedule`,
      undefined,
      signal,
    );
    return (await res.json()) as ScheduleResponse;
  } catch (err) {
    throw parseApiRequestError(err);
  }
}

export async function completeWindow(
  windowId: string,
  body: CompleteWindowBody,
): Promise<CompleteResult> {
  try {
    const res = await apiRequest(
      'POST',
      `/api/schedule/windows/${encodeURIComponent(windowId)}/complete`,
      body,
    );
    const data = (await res.json()) as {
      completion: Completion;
      window: { id: string; state: string };
    };
    return {
      kind: 'done',
      completion: data.completion,
      window: data.window,
    };
  } catch (err) {
    const apiErr = parseApiRequestError(err);
    if (apiErr.status === 409 && apiErr.data?.completion) {
      return {
        kind: 'conflict',
        error: apiErr.message || 'This window is already marked done.',
        completion: apiErr.data.completion as Completion,
      };
    }
    throw apiErr;
  }
}

export async function undoCompletion(completionId: string): Promise<ScheduleWindow> {
  try {
    const res = await apiRequest(
      'POST',
      `/api/schedule/completions/${encodeURIComponent(completionId)}/undo`,
    );
    return (await res.json()) as ScheduleWindow;
  } catch (err) {
    throw parseApiRequestError(err);
  }
}

export async function listPhotos(completionId: string, signal?: AbortSignal): Promise<Photo[]> {
  try {
    const res = await apiRequest(
      'GET',
      `/api/schedule/completions/${encodeURIComponent(completionId)}/photos`,
      undefined,
      signal,
    );
    return (await res.json()) as Photo[];
  } catch (err) {
    throw parseApiRequestError(err);
  }
}
