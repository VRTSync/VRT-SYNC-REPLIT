import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import * as Crypto from 'expo-crypto';
import * as Haptics from 'expo-haptics';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from './AuthContext';
import { useOffline } from './OfflineContext';
import { scheduleKey, undoCompletion } from '@/lib/schedule/api';
import {
  cleanupOtherUsersMarks,
  copySchedulePhotosToQueueDir,
  createScheduleMarkEntry,
  deleteSchedulePhotoDir,
  getNextBackoffMs,
  loadMarkQueue,
  processScheduleMarkEntry,
  saveMarkQueue,
  sweepOrphanedSchedulePhotoDirs,
  type ScheduleMarkEntry,
} from '@/lib/schedule/markQueue';

export interface AddMarkParams {
  communityId: string;
  windowId: string;
  serviceName: string;
  completedOn: string;
  note: string;
  photoUris: string[];
}

export interface QueueToastState {
  key: number;
  message: string;
  tone: 'success' | 'offline' | 'error';
  undoEntryId?: string;
  undoCompletionId?: string;
  communityId?: string;
}

interface ScheduleQueueContextValue {
  entries: ScheduleMarkEntry[];
  pendingCount: number;
  pending: (communityId: string) => ScheduleMarkEntry[];
  add: (params: AddMarkParams) => Promise<ScheduleMarkEntry>;
  remove: (id: string) => Promise<void>;
  retry: (id: string) => Promise<void>;
  sendNow: () => Promise<void>;
  clearAllForCurrentUser: () => Promise<void>;
  queueToast: QueueToastState | null;
  showQueueToast: (toast: Omit<QueueToastState, 'key'>) => void;
  dismissQueueToast: () => void;
}

const ScheduleQueueContext = createContext<ScheduleQueueContextValue | null>(null);

export function ScheduleQueueProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { isOnline } = useOffline();
  const queryClient = useQueryClient();

  const [entries, setEntries] = useState<ScheduleMarkEntry[]>([]);
  const [queueToast, setQueueToast] = useState<QueueToastState | null>(null);

  const entriesRef = useRef<ScheduleMarkEntry[]>([]);
  const sendingRef = useRef(false);
  const rerunRequestedRef = useRef(false);
  const rerunIgnoreBackoffRef = useRef(false);
  const cancelledInFlightIdsRef = useRef<Set<string>>(new Set());
  const loadedRef = useRef(false);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevOnlineRef = useRef(isOnline);
  const userIdRef = useRef<string | null>(user?.id ?? null);
  const isOnlineRef = useRef(isOnline);

  userIdRef.current = user?.id ?? null;
  isOnlineRef.current = isOnline;

  const setEntriesSynced = useCallback((next: ScheduleMarkEntry[]) => {
    entriesRef.current = next;
    setEntries(next);
  }, []);

  const showQueueToast = useCallback((toast: Omit<QueueToastState, 'key'>) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setQueueToast({ ...toast, key: Date.now() });
    toastTimerRef.current = setTimeout(() => {
      setQueueToast(null);
      toastTimerRef.current = null;
    }, 4500);
  }, []);

  const dismissQueueToast = useCallback(() => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setQueueToast(null);
  }, []);

  useEffect(() => {
    return () => {
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const scheduleNextRetryTimer = useCallback(
    (list: ScheduleMarkEntry[], trigger: () => void) => {
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      const now = Date.now();
      let soonest: number | null = null;
      for (const e of list) {
        if (e.state === 'queued' && e.nextRetryAt && e.nextRetryAt > now) {
          if (soonest === null || e.nextRetryAt < soonest) {
            soonest = e.nextRetryAt;
          }
        }
      }
      if (soonest !== null) {
        const delay = Math.max(1000, soonest - now);
        retryTimerRef.current = setTimeout(() => {
          retryTimerRef.current = null;
          trigger();
        }, delay);
      }
    },
    [],
  );

  const runQueue = useCallback(
    async (options?: { immediateEntryId?: string; ignoreBackoff?: boolean }) => {
      if (sendingRef.current) {
        rerunRequestedRef.current = true;
        if (options?.ignoreBackoff) {
          rerunIgnoreBackoffRef.current = true;
        }
        return;
      }
      const currentUserId = userIdRef.current;
      if (!currentUserId || !isOnlineRef.current) return;

      const now = Date.now();
      const eligible = entriesRef.current.filter(e => {
        if (e.userId !== currentUserId) return false;
        if (e.state !== 'queued') return false;
        if (!options?.ignoreBackoff && e.nextRetryAt && e.nextRetryAt > now) return false;
        return true;
      });
      if (eligible.length === 0) {
        scheduleNextRetryTimer(entriesRef.current, () => {
          void runQueue();
        });
        return;
      }

      sendingRef.current = true;
      rerunRequestedRef.current = false;
      rerunIgnoreBackoffRef.current = false;
      let sentCount = 0;
      let lastSentServiceName = '';
      let lastSentCompletionId: string | undefined;
      let lastSentCommunityId: string | undefined;

      try {
        // Process oldest first, one at a time
        const ordered = [...eligible].sort((a, b) => a.createdAt.localeCompare(b.createdAt));

        for (const target of ordered) {
          // Verify entry still exists and is queued (could have been removed by user while sending)
          const current = entriesRef.current.find(e => e.id === target.id);
          if (!current || current.state !== 'queued' || current.userId !== currentUserId) {
            continue;
          }

          // Mark sending
          const withSending = entriesRef.current.map(e =>
            e.id === target.id ? { ...e, state: 'sending' as const, message: undefined } : e,
          );
          setEntriesSynced(withSending);
          await saveMarkQueue(withSending);

          const persistEntryUpdate = async (updated: ScheduleMarkEntry) => {
            const next = entriesRef.current.map(e => (e.id === updated.id ? updated : e));
            setEntriesSynced(next);
            await saveMarkQueue(next);
          };

          const result = await processScheduleMarkEntry(
            { ...current, state: 'sending' },
            currentUserId,
            persistEntryUpdate,
          );

          // Entry might have been removed while in flight
          const wasCancelledInFlight = cancelledInFlightIdsRef.current.delete(target.id);
          const stillExists = entriesRef.current.some(e => e.id === target.id);
          if (wasCancelledInFlight || !stillExists) {
            deleteSchedulePhotoDir(target.id);
            if (result.outcome === 'sent') {
              try {
                await undoCompletion(result.completion.id);
              } catch (err) {
                console.warn('[ScheduleQueue] Failed to undo cancelled in-flight completion:', err);
              }
              queryClient.invalidateQueries({ queryKey: scheduleKey(target.communityId) });
            }
            continue;
          }

          if (result.outcome === 'sent') {
            const next = entriesRef.current.filter(e => e.id !== target.id);
            setEntriesSynced(next);
            await saveMarkQueue(next);
            deleteSchedulePhotoDir(target.id);
            queryClient.invalidateQueries({ queryKey: scheduleKey(target.communityId) });
            sentCount += 1;
            lastSentServiceName = target.serviceName;
            lastSentCompletionId = result.completion.id;
            lastSentCommunityId = target.communityId;
          } else if (result.outcome === 'conflict') {
            const next = entriesRef.current.map(e =>
              e.id === target.id
                ? { ...e, state: 'conflict' as const, message: result.message }
                : e,
            );
            setEntriesSynced(next);
            await saveMarkQueue(next);
            queryClient.invalidateQueries({ queryKey: scheduleKey(target.communityId) });
          } else if (result.outcome === 'failed') {
            const next = entriesRef.current.map(e =>
              e.id === target.id
                ? { ...e, state: 'failed' as const, message: result.message }
                : e,
            );
            setEntriesSynced(next);
            await saveMarkQueue(next);
          } else {
            // retry with backoff
            const retryCount = (current.retryCount ?? 0) + 1;
            const backoffMs = getNextBackoffMs(retryCount - 1);
            const next = entriesRef.current.map(e =>
              e.id === target.id
                ? {
                    ...e,
                    state: 'queued' as const,
                    retryCount,
                    nextRetryAt: Date.now() + backoffMs,
                    message: result.message,
                  }
                : e,
            );
            setEntriesSynced(next);
            await saveMarkQueue(next);
          }
        }
      } finally {
        sendingRef.current = false;
      }

      if (sentCount > 0) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        const isSingleImmediate =
          sentCount === 1 && options?.immediateEntryId && lastSentCompletionId;
        if (isSingleImmediate) {
          showQueueToast({
            message: `${lastSentServiceName} marked done`,
            tone: 'success',
            undoCompletionId: lastSentCompletionId,
            communityId: lastSentCommunityId,
          });
        } else {
          showQueueToast({
            message: sentCount === 1 ? '1 mark sent' : `${sentCount} marks sent`,
            tone: 'success',
          });
        }
      }

      const nowAfter = Date.now();
      const hasMoreReady = entriesRef.current.some(
        e =>
          e.userId === currentUserId &&
          e.state === 'queued' &&
          (!e.nextRetryAt || e.nextRetryAt <= nowAfter),
      );
      if (rerunRequestedRef.current || hasMoreReady) {
        const ignoreBackoff = rerunIgnoreBackoffRef.current;
        rerunRequestedRef.current = false;
        rerunIgnoreBackoffRef.current = false;
        void runQueue({ ignoreBackoff });
        return;
      }

      scheduleNextRetryTimer(entriesRef.current, () => {
        void runQueue();
      });
    },
    [queryClient, scheduleNextRetryTimer, setEntriesSynced, showQueueToast],
  );

  // Load persisted queue and clean up other users' entries when user changes
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const loaded = await loadMarkQueue();
      if (cancelled) return;

      if (user?.id) {
        const { kept, removedIds } = cleanupOtherUsersMarks(loaded, user.id);
        if (removedIds.length > 0) {
          await saveMarkQueue(kept);
        }
        sweepOrphanedSchedulePhotoDirs(new Set(kept.map(e => e.id)));
        setEntriesSynced(kept);
        loadedRef.current = true;
        if (isOnlineRef.current && kept.some(e => e.state === 'queued')) {
          void runQueue({ ignoreBackoff: true });
        }
      } else {
        setEntriesSynced([]);
        loadedRef.current = true;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.id, runQueue, setEntriesSynced]);

  // Run when isOnline turns true
  useEffect(() => {
    const wasOnline = prevOnlineRef.current;
    prevOnlineRef.current = isOnline;
    if (!wasOnline && isOnline && loadedRef.current && user?.id) {
      void runQueue({ ignoreBackoff: true });
    }
  }, [isOnline, user?.id, runQueue]);

  // Run when app becomes active
  useEffect(() => {
    const handleAppState = (nextState: AppStateStatus) => {
      if (nextState === 'active' && loadedRef.current && isOnlineRef.current && userIdRef.current) {
        void runQueue({ ignoreBackoff: true });
      }
    };
    const sub = AppState.addEventListener('change', handleAppState);
    return () => sub.remove();
  }, [runQueue]);

  const add = useCallback(
    async (params: AddMarkParams): Promise<ScheduleMarkEntry> => {
      const currentUserId = userIdRef.current;
      if (!currentUserId) {
        throw new Error('Must be signed in to mark a service done');
      }
      const id = Crypto.randomUUID();
      const photos = await copySchedulePhotosToQueueDir(id, params.photoUris);
      const entry = createScheduleMarkEntry(
        {
          userId: currentUserId,
          communityId: params.communityId,
          windowId: params.windowId,
          serviceName: params.serviceName,
          completedOn: params.completedOn,
          note: params.note,
          photoUris: params.photoUris,
        },
        photos,
        id,
      );

      const next = [...entriesRef.current, entry];
      setEntriesSynced(next);
      await saveMarkQueue(next);

      if (isOnlineRef.current) {
        void runQueue({ immediateEntryId: entry.id, ignoreBackoff: true });
      } else {
        showQueueToast({
          message: `${params.serviceName} saved on this phone · sends when you have signal`,
          tone: 'offline',
          undoEntryId: entry.id,
          communityId: params.communityId,
        });
      }

      return entry;
    },
    [runQueue, setEntriesSynced, showQueueToast],
  );

  const remove = useCallback(
    async (id: string) => {
      const existing = entriesRef.current.find(e => e.id === id);
      if (existing?.state === 'sending') {
        cancelledInFlightIdsRef.current.add(id);
      }
      const next = entriesRef.current.filter(e => e.id !== id);
      setEntriesSynced(next);
      await saveMarkQueue(next);
      deleteSchedulePhotoDir(id);
    },
    [setEntriesSynced],
  );

  const retry = useCallback(
    async (id: string) => {
      const next = entriesRef.current.map(e =>
        e.id === id
          ? { ...e, state: 'queued' as const, message: undefined, retryCount: 0, nextRetryAt: undefined }
          : e,
      );
      setEntriesSynced(next);
      await saveMarkQueue(next);
      if (isOnlineRef.current) {
        void runQueue({ ignoreBackoff: true });
      }
    },
    [runQueue, setEntriesSynced],
  );

  const sendNow = useCallback(async () => {
    await runQueue({ ignoreBackoff: true });
  }, [runQueue]);

  const clearAllForCurrentUser = useCallback(async () => {
    const currentUserId = userIdRef.current;
    const toRemove = entriesRef.current.filter(e => !currentUserId || e.userId === currentUserId);
    for (const e of toRemove) {
      deleteSchedulePhotoDir(e.id);
    }
    const remaining = entriesRef.current.filter(e => currentUserId && e.userId !== currentUserId);
    setEntriesSynced(remaining);
    await saveMarkQueue(remaining);
  }, [setEntriesSynced]);

  const pending = useCallback(
    (communityId: string) =>
      entries.filter(e => e.communityId === communityId && (!user?.id || e.userId === user.id)),
    [entries, user?.id],
  );

  const pendingCount = useMemo(
    () => entries.filter(e => !user?.id || e.userId === user.id).length,
    [entries, user?.id],
  );

  const value = useMemo<ScheduleQueueContextValue>(
    () => ({
      entries,
      pendingCount,
      pending,
      add,
      remove,
      retry,
      sendNow,
      clearAllForCurrentUser,
      queueToast,
      showQueueToast,
      dismissQueueToast,
    }),
    [
      entries,
      pendingCount,
      pending,
      add,
      remove,
      retry,
      sendNow,
      clearAllForCurrentUser,
      queueToast,
      showQueueToast,
      dismissQueueToast,
    ],
  );

  return <ScheduleQueueContext.Provider value={value}>{children}</ScheduleQueueContext.Provider>;
}

export function useScheduleQueue(): ScheduleQueueContextValue {
  const ctx = useContext(ScheduleQueueContext);
  if (!ctx) throw new Error('useScheduleQueue must be used within ScheduleQueueProvider');
  return ctx;
}
