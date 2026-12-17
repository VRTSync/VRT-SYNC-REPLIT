import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  cleanupOtherUsersMarks,
  getNextBackoffMs,
  loadMarkQueue,
  processScheduleMarkEntry,
  SCHEDULE_MARKS_STORAGE_KEY,
  type ScheduleMarkEntry,
} from '@/lib/schedule/markQueue';
import * as scheduleApi from '@/lib/schedule/api';

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(),
  setItem: jest.fn(),
  removeItem: jest.fn(),
}));

jest.mock('expo-file-system', () => ({
  Directory: jest.fn().mockImplementation(() => ({
    exists: false,
    create: jest.fn(),
    delete: jest.fn(),
    list: jest.fn(() => []),
  })),
  File: jest.fn().mockImplementation((uri: string) => ({
    uri,
    copy: jest.fn(),
  })),
  Paths: {
    document: '/mock-doc',
  },
}));

jest.mock('expo-crypto', () => ({
  randomUUID: jest.fn(() => 'mock-uuid'),
}));

jest.mock('@/client/utils/objectStorageExpo', () => ({
  uploadFileToStorage: jest.fn(),
}));

jest.mock('@/lib/query-client', () => ({
  apiRequest: jest.fn(),
  getApiUrl: jest.fn(() => 'https://example.test'),
}));

function makeEntry(overrides: Partial<ScheduleMarkEntry> = {}): ScheduleMarkEntry {
  return {
    id: 'entry-1',
    userId: 'user-1',
    communityId: 'comm-1',
    windowId: 'win-1',
    serviceName: 'Irrigation winterization',
    completedOn: '2026-12-15',
    note: 'All zones blown out',
    photos: [{ localUri: 'file:///pending-schedule-photos/entry-1/0.jpg', key: 'photo-key-1' }],
    state: 'queued',
    createdAt: '2026-12-15T12:00:00Z',
    ...overrides,
  };
}

describe('schedule markQueue', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('resets sending entries to queued on load', async () => {
    (AsyncStorage.getItem as jest.Mock).mockResolvedValueOnce(
      JSON.stringify([makeEntry({ state: 'sending' })]),
    );
    const loaded = await loadMarkQueue();
    expect(AsyncStorage.getItem).toHaveBeenCalledWith(SCHEDULE_MARKS_STORAGE_KEY);
    expect(loaded).toHaveLength(1);
    expect(loaded[0].state).toBe('queued');
  });

  it('cleans up other users entries and keeps current user entries', () => {
    const entries = [
      makeEntry({ id: 'e1', userId: 'user-1' }),
      makeEntry({ id: 'e2', userId: 'user-2' }),
    ];
    const { kept, removedIds } = cleanupOtherUsersMarks(entries, 'user-1');
    expect(kept.map(e => e.id)).toEqual(['e1']);
    expect(removedIds).toEqual(['e2']);
  });

  it('uploads photos, persists uploadURL, and completes window on 200', async () => {
    const entry = makeEntry();
    const persisted: ScheduleMarkEntry[] = [];
    const uploadFn = jest.fn().mockResolvedValue('https://storage.example/upload-1');
    const completeSpy = jest.spyOn(scheduleApi, 'completeWindow').mockResolvedValue({
      kind: 'done',
      completion: {
        id: 'comp-1',
        completedOn: '2026-12-15',
        completedBy: { id: 'user-1', name: 'Alex' },
        note: 'All zones blown out',
        photoCount: 1,
        canUndo: true,
      },
      window: { id: 'win-1', state: 'done' },
    });

    const result = await processScheduleMarkEntry(
      entry,
      'user-1',
      async updated => {
        persisted.push(updated);
      },
      uploadFn,
    );

    expect(uploadFn).toHaveBeenCalledTimes(1);
    expect(persisted).toHaveLength(1);
    expect(persisted[0].photos[0].uploadURL).toBe('https://storage.example/upload-1');
    expect(completeSpy).toHaveBeenCalledWith('win-1', {
      completedOn: '2026-12-15',
      note: 'All zones blown out',
      photos: [{ uploadURL: 'https://storage.example/upload-1', idempotencyKey: 'photo-key-1' }],
    });
    expect(result.outcome).toBe('sent');
  });

  it('treats 409 by same user as sent and 409 by someone else as conflict', async () => {
    const entry = makeEntry({ photos: [] });

    jest.spyOn(scheduleApi, 'completeWindow').mockResolvedValueOnce({
      kind: 'conflict',
      error: 'Already marked done',
      completion: {
        id: 'comp-1',
        completedOn: '2026-12-15',
        completedBy: { id: 'user-1', name: 'Alex' },
        note: null,
        photoCount: 0,
        canUndo: true,
      },
    });
    const sameUserRes = await processScheduleMarkEntry(entry, 'user-1', async () => {});
    expect(sameUserRes.outcome).toBe('sent');

    jest.spyOn(scheduleApi, 'completeWindow').mockResolvedValueOnce({
      kind: 'conflict',
      error: 'Already marked done',
      completion: {
        id: 'comp-2',
        completedOn: '2026-12-14',
        completedBy: { id: 'user-9', name: 'Jordan' },
        note: null,
        photoCount: 0,
        canUndo: false,
      },
    });
    const otherUserRes = await processScheduleMarkEntry(entry, 'user-1', async () => {});
    expect(otherUserRes.outcome).toBe('conflict');
    if (otherUserRes.outcome === 'conflict') {
      expect(otherUserRes.message).toBe(
        "Already marked done by Jordan on Dec 14. Your mark wasn't sent.",
      );
    }
  });

  it('clears uploadURL and retries once on 400 INVALID_UPLOAD_URL', async () => {
    const entry = makeEntry({
      photos: [
        {
          localUri: 'file:///p.jpg',
          key: 'k1',
          uploadURL: 'https://storage.example/stale-url',
        },
      ],
    });
    const uploadFn = jest.fn().mockResolvedValue('https://storage.example/fresh-url');
    const completeSpy = jest
      .spyOn(scheduleApi, 'completeWindow')
      .mockRejectedValueOnce(
        new scheduleApi.ScheduleApiError(400, 'Invalid upload URL', 'INVALID_UPLOAD_URL'),
      )
      .mockResolvedValueOnce({
        kind: 'done',
        completion: {
          id: 'comp-3',
          completedOn: '2026-12-15',
          completedBy: { id: 'user-1', name: 'Alex' },
          note: null,
          photoCount: 1,
          canUndo: true,
        },
        window: { id: 'win-1', state: 'done' },
      });

    const result = await processScheduleMarkEntry(entry, 'user-1', async () => {}, uploadFn);
    expect(uploadFn).toHaveBeenCalledTimes(1);
    expect(completeSpy).toHaveBeenCalledTimes(2);
    expect(result.outcome).toBe('sent');
  });

  it('marks failed on 400 PHOTO_REQUIRED and retry on 5xx / network error', async () => {
    const entry = makeEntry({ photos: [] });

    jest
      .spyOn(scheduleApi, 'completeWindow')
      .mockRejectedValueOnce(
        new scheduleApi.ScheduleApiError(400, 'This service needs at least one photo.', 'PHOTO_REQUIRED'),
      );
    const failedRes = await processScheduleMarkEntry(entry, 'user-1', async () => {});
    expect(failedRes).toEqual({
      outcome: 'failed',
      message: 'This service needs at least one photo.',
    });

    jest
      .spyOn(scheduleApi, 'completeWindow')
      .mockRejectedValueOnce(new scheduleApi.ScheduleApiError(0, 'Network error'));
    const retryRes = await processScheduleMarkEntry(entry, 'user-1', async () => {});
    expect(retryRes.outcome).toBe('retry');
  });

  it('uses 30s, 2m, 10m retry backoff schedule', () => {
    expect(getNextBackoffMs(0)).toBe(30_000);
    expect(getNextBackoffMs(1)).toBe(120_000);
    expect(getNextBackoffMs(2)).toBe(600_000);
    expect(getNextBackoffMs(5)).toBe(600_000);
  });
});
