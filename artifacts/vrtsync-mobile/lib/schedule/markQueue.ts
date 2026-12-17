import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import { Directory as FSDirectory, File as FSFile, Paths as FSPaths } from 'expo-file-system';
import { Platform } from 'react-native';
import { uploadFileToStorage } from '@/client/utils/objectStorageExpo';
import { getApiUrl } from '@/lib/query-client';
import {
  completeWindow,
  parseApiRequestError,
  ScheduleApiError,
  type Completion,
} from './api';
import { formatShortDate } from './model';

export const SCHEDULE_MARKS_STORAGE_KEY = 'vrt-schedule-marks-v1';
export const SCHEDULE_PHOTOS_DIR_NAME = 'pending-schedule-photos';
export const RETRY_BACKOFF_MS = [30_000, 120_000, 600_000] as const;

export interface ScheduleMarkPhoto {
  localUri: string;
  key: string;
  uploadURL?: string;
}

export interface ScheduleMarkEntry {
  id: string;
  userId: string;
  communityId: string;
  windowId: string;
  serviceName: string;
  completedOn: string;
  note: string;
  photos: ScheduleMarkPhoto[];
  state: 'queued' | 'sending' | 'failed' | 'conflict';
  message?: string;
  createdAt: string;
  retryCount?: number;
  nextRetryAt?: number;
}

export interface AddScheduleMarkInput {
  userId: string;
  communityId: string;
  windowId: string;
  serviceName: string;
  completedOn: string;
  note: string;
  photoUris: string[];
}

export type ProcessEntryResult =
  | { outcome: 'sent'; completion: Completion }
  | { outcome: 'conflict'; message: string; completion: Completion }
  | { outcome: 'failed'; message: string }
  | { outcome: 'retry'; message: string };

export async function loadMarkQueue(): Promise<ScheduleMarkEntry[]> {
  try {
    const raw = await AsyncStorage.getItem(SCHEDULE_MARKS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((entry: ScheduleMarkEntry) =>
      entry.state === 'sending' ? { ...entry, state: 'queued' as const } : entry,
    );
  } catch (err) {
    console.warn('[ScheduleQueue] Failed to load queue:', err);
    return [];
  }
}

export async function saveMarkQueue(entries: ScheduleMarkEntry[]): Promise<void> {
  await AsyncStorage.setItem(SCHEDULE_MARKS_STORAGE_KEY, JSON.stringify(entries));
}

export function deleteSchedulePhotoDir(entryId: string): void {
  if (Platform.OS === 'web') return;
  try {
    const dir = new FSDirectory(FSPaths.document, SCHEDULE_PHOTOS_DIR_NAME, entryId);
    if (dir.exists) {
      dir.delete();
    }
  } catch (err) {
    console.warn(`[ScheduleQueue] Failed to delete photo dir for ${entryId}:`, err);
  }
}

export function sweepOrphanedSchedulePhotoDirs(knownIds: Set<string>): void {
  if (Platform.OS === 'web') return;
  try {
    const root = new FSDirectory(FSPaths.document, SCHEDULE_PHOTOS_DIR_NAME);
    if (!root.exists) return;
    for (const entry of root.list()) {
      const name = entry.uri.replace(/\/$/, '').split('/').pop();
      if (entry instanceof FSDirectory && name && !knownIds.has(name)) {
        try {
          entry.delete();
        } catch (err) {
          console.warn(`[ScheduleQueue] Failed to sweep orphan dir ${name}:`, err);
        }
      }
    }
  } catch (err) {
    console.warn('[ScheduleQueue] Orphan sweep failed:', err);
  }
}

export async function copySchedulePhotosToQueueDir(
  entryId: string,
  photoUris: string[],
): Promise<ScheduleMarkPhoto[]> {
  const photos: ScheduleMarkPhoto[] = [];
  for (let i = 0; i < photoUris.length; i++) {
    const uri = photoUris[i];
    const key = Crypto.randomUUID();
    let localUri = uri;

    if (Platform.OS !== 'web') {
      try {
        const destDir = new FSDirectory(FSPaths.document, SCHEDULE_PHOTOS_DIR_NAME, entryId);
        destDir.create({ intermediates: true, idempotent: true });
        const destFile = new FSFile(FSPaths.document, SCHEDULE_PHOTOS_DIR_NAME, entryId, `${i}.jpg`);
        new FSFile(uri).copy(destFile);
        localUri = destFile.uri;
      } catch (err) {
        console.warn(`[ScheduleQueue] Failed to copy photo ${i} for ${entryId}:`, err);
      }
    }

    photos.push({ localUri, key });
  }
  return photos;
}

export async function uploadSchedulePhoto(localUri: string): Promise<string> {
  if (Platform.OS === 'web') {
    const apiUrl = getApiUrl();
    const presignRes = await fetch(new URL('/api/objects/upload', apiUrl).toString(), {
      method: 'POST',
      credentials: 'include',
    });
    if (!presignRes.ok) {
      throw new ScheduleApiError(presignRes.status, `Failed to get upload URL (${presignRes.status})`);
    }
    const { uploadURL } = (await presignRes.json()) as { uploadURL?: string };
    if (!uploadURL) {
      throw new ScheduleApiError(500, 'No uploadURL returned from server');
    }
    const blob = await fetch(localUri).then(r => r.blob());
    const putRes = await fetch(uploadURL, {
      method: 'PUT',
      body: blob,
      headers: { 'Content-Type': blob.type || 'image/jpeg' },
    });
    if (!putRes.ok) {
      throw new ScheduleApiError(putRes.status, `Upload failed (${putRes.status})`);
    }
    return uploadURL;
  }

  const file = new FSFile(localUri);
  return uploadFileToStorage(file);
}

export function createScheduleMarkEntry(
  input: AddScheduleMarkInput,
  photos: ScheduleMarkPhoto[],
  id: string = Crypto.randomUUID(),
): ScheduleMarkEntry {
  return {
    id,
    userId: input.userId,
    communityId: input.communityId,
    windowId: input.windowId,
    serviceName: input.serviceName,
    completedOn: input.completedOn,
    note: input.note,
    photos,
    state: 'queued',
    createdAt: new Date().toISOString(),
    retryCount: 0,
  };
}

export function cleanupOtherUsersMarks(
  entries: ScheduleMarkEntry[],
  currentUserId: string,
): { kept: ScheduleMarkEntry[]; removedIds: string[] } {
  const kept: ScheduleMarkEntry[] = [];
  const removedIds: string[] = [];
  for (const entry of entries) {
    if (entry.userId === currentUserId) {
      kept.push(entry);
    } else {
      removedIds.push(entry.id);
      deleteSchedulePhotoDir(entry.id);
    }
  }
  return { kept, removedIds };
}

export function getNextBackoffMs(retryCount: number): number {
  const idx = Math.min(Math.max(0, retryCount), RETRY_BACKOFF_MS.length - 1);
  return RETRY_BACKOFF_MS[idx];
}

export async function processScheduleMarkEntry(
  initialEntry: ScheduleMarkEntry,
  currentUserId: string,
  onEntryUpdated: (updated: ScheduleMarkEntry) => Promise<void>,
  uploadFn: (localUri: string) => Promise<string> = uploadSchedulePhoto,
): Promise<ProcessEntryResult> {
  let entry = initialEntry;
  let retriedInvalidUploadUrl = false;

  while (true) {
    // 1. Upload any photos that do not yet have an uploadURL
    const updatedPhotos = [...entry.photos];
    for (let i = 0; i < updatedPhotos.length; i++) {
      const photo = updatedPhotos[i];
      if (photo.uploadURL) continue;
      try {
        const uploadURL = await uploadFn(photo.localUri);
        updatedPhotos[i] = { ...photo, uploadURL };
        entry = { ...entry, photos: [...updatedPhotos] };
        await onEntryUpdated(entry);
      } catch (err) {
        const apiErr = parseApiRequestError(err);
        if (apiErr.status === 400 || apiErr.status === 403 || apiErr.status === 404) {
          return { outcome: 'failed', message: apiErr.message };
        }
        return { outcome: 'retry', message: apiErr.message };
      }
    }

    // 2. Call completeWindow with all photos
    try {
      const result = await completeWindow(entry.windowId, {
        completedOn: entry.completedOn,
        note: entry.note.trim() || null,
        photos:
          entry.photos.length > 0
            ? entry.photos.map(p => ({ uploadURL: p.uploadURL!, idempotencyKey: p.key }))
            : undefined,
      });

      if (result.kind === 'done') {
        return { outcome: 'sent', completion: result.completion };
      }

      // 409 conflict
      if (result.completion.completedBy.id === currentUserId) {
        return { outcome: 'sent', completion: result.completion };
      }
      const who = result.completion.completedBy.name || 'someone else';
      const when = formatShortDate(result.completion.completedOn);
      return {
        outcome: 'conflict',
        message: `Already marked done by ${who} on ${when}. Your mark wasn't sent.`,
        completion: result.completion,
      };
    } catch (err) {
      const apiErr = parseApiRequestError(err);

      if (apiErr.status === 400 && apiErr.code === 'INVALID_UPLOAD_URL' && !retriedInvalidUploadUrl) {
        retriedInvalidUploadUrl = true;
        const clearedPhotos = entry.photos.map(p => ({ localUri: p.localUri, key: p.key }));
        entry = { ...entry, photos: clearedPhotos };
        await onEntryUpdated(entry);
        continue;
      }

      if (apiErr.status === 400 || apiErr.status === 403 || apiErr.status === 404) {
        return { outcome: 'failed', message: apiErr.message };
      }

      // Network error (status 0), 422 UPLOAD_NOT_RECEIVED, or 5xx -> retry with backoff
      return { outcome: 'retry', message: apiErr.message };
    }
  }
}
