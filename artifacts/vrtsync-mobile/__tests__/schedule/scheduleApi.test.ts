import { apiRequest } from '@/lib/query-client';
import {
  completeWindow,
  getSchedule,
  parseApiRequestError,
  ScheduleApiError,
  scheduleKey,
} from '@/lib/schedule/api';

jest.mock('@/lib/query-client', () => ({
  apiRequest: jest.fn(),
  getApiUrl: jest.fn(() => 'https://example.test'),
}));

describe('schedule api client', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('builds scheduleKey', () => {
    expect(scheduleKey('comm-1')).toEqual(['schedule', 'comm-1']);
  });

  it('parses status and JSON code/error from apiRequest error strings', () => {
    const err = parseApiRequestError(
      new Error('400: {"error":"This service needs at least one photo.","code":"PHOTO_REQUIRED"}'),
    );
    expect(err).toBeInstanceOf(ScheduleApiError);
    expect(err.status).toBe(400);
    expect(err.code).toBe('PHOTO_REQUIRED');
    expect(err.message).toBe('This service needs at least one photo.');

    const netErr = parseApiRequestError(new Error('Network request failed'));
    expect(netErr.status).toBe(0);
    expect(netErr.message).toBe('Network request failed');
  });

  it('returns done on 200 and conflict on 409 with completion payload', async () => {
    const completion = {
      id: 'c1',
      completedOn: '2026-12-15',
      completedBy: { id: 'u2', name: 'Sam' },
      note: null,
      photoCount: 1,
      canUndo: false,
    };

    (apiRequest as jest.Mock).mockResolvedValueOnce({
      json: async () => ({ completion, window: { id: 'w1', state: 'done' } }),
    });
    const okRes = await completeWindow('w1', { completedOn: '2026-12-15', note: null });
    expect(okRes).toEqual({ kind: 'done', completion, window: { id: 'w1', state: 'done' } });

    (apiRequest as jest.Mock).mockRejectedValueOnce(
      new Error(`409: ${JSON.stringify({ error: 'This window is already marked done.', completion })}`),
    );
    const conflictRes = await completeWindow('w1', { completedOn: '2026-12-15', note: null });
    expect(conflictRes).toEqual({
      kind: 'conflict',
      error: 'This window is already marked done.',
      completion,
    });
  });

  it('throws ScheduleApiError with code on 400 PHOTO_REQUIRED and 403', async () => {
    (apiRequest as jest.Mock).mockRejectedValueOnce(
      new Error('400: {"error":"This service needs at least one photo.","code":"PHOTO_REQUIRED"}'),
    );
    await expect(
      completeWindow('w1', { completedOn: '2026-12-15', note: null }),
    ).rejects.toMatchObject({
      status: 400,
      code: 'PHOTO_REQUIRED',
      message: 'This service needs at least one photo.',
    });

    (apiRequest as jest.Mock).mockRejectedValueOnce(new Error('403: {"error":"Access denied"}'));
    await expect(getSchedule('comm-1')).rejects.toMatchObject({
      status: 403,
      message: 'Access denied',
    });
  });
});
