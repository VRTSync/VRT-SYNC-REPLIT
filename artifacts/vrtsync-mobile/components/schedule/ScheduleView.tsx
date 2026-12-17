import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  RefreshControl,
  TouchableOpacity,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/client/contexts/AuthContext';
import { useOffline } from '@/client/contexts/OfflineContext';
import { useScheduleQueue } from '@/client/contexts/ScheduleQueueContext';
import {
  getSchedule,
  scheduleKey,
  undoCompletion,
  type ScheduleResponse,
} from '@/lib/schedule/api';
import {
  groupForList,
  isHoaRole,
  type PendingScheduleMarkLike,
  type ScheduleRowItem,
} from '@/lib/schedule/model';
import SummaryCard from './SummaryCard';
import ListTabs, { type ScheduleListTab } from './ListTabs';
import ServiceRow, { GroupHeader } from './ServiceRow';
import ServiceSheet from './ServiceSheet';
import MarkDoneSheet from './MarkDoneSheet';
import ScheduleToast from './ScheduleToast';

interface ScheduleViewProps {
  communityId: string;
  canMark?: boolean;
}

export default function ScheduleView({ communityId, canMark = false }: ScheduleViewProps) {
  const { user } = useAuth();
  const { isOnline } = useOffline();
  const queryClient = useQueryClient();
  const {
    pending,
    add,
    remove,
    retry,
    sendNow,
    queueToast,
    showQueueToast,
    dismissQueueToast,
  } = useScheduleQueue();

  const [selectedContractId, setSelectedContractId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ScheduleListTab>('need');
  const [sheetItem, setSheetItem] = useState<ScheduleRowItem | null>(null);
  const [markItem, setMarkItem] = useState<ScheduleRowItem | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const role = user?.role;
  const hoa = isHoaRole(role);
  const isBoard = role === 'hoa_member';

  const {
    data,
    isLoading,
    isError,
    refetch,
  } = useQuery<ScheduleResponse>({
    queryKey: scheduleKey(communityId),
    queryFn: ({ signal }) => getSchedule(communityId, signal),
    enabled: !!communityId,
    staleTime: 60_000,
  });

  const contracts = data?.contracts ?? [];
  const today = data?.today ?? new Date().toISOString().slice(0, 10);

  useEffect(() => {
    if (contracts.length > 0 && (!selectedContractId || !contracts.some(c => c.id === selectedContractId))) {
      setSelectedContractId(contracts[0].id);
    }
  }, [contracts, selectedContractId]);

  const activeContract = useMemo(
    () => contracts.find(c => c.id === selectedContractId) ?? contracts[0] ?? null,
    [contracts, selectedContractId],
  );

  const communityPending = useMemo(() => pending(communityId), [pending, communityId]);

  const pendingByWindow = useMemo(() => {
    const map = new Map<string, PendingScheduleMarkLike>();
    for (const p of communityPending) {
      map.set(p.windowId, p);
    }
    return map;
  }, [communityPending]);

  const waitingCount = useMemo(
    () => communityPending.filter(p => p.state === 'queued' || p.state === 'sending').length,
    [communityPending],
  );

  const problemEntries = useMemo(
    () => communityPending.filter(p => p.state === 'conflict' || p.state === 'failed'),
    [communityPending],
  );

  const grouped = useMemo(() => {
    if (!activeContract) return null;
    return groupForList(activeContract.services, today, role, communityPending);
  }, [activeContract, today, role, communityPending]);

  const effectiveCanMark = Boolean(canMark && activeContract?.canComplete);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      if (isOnline) {
        await sendNow();
      }
      await refetch();
    } finally {
      setRefreshing(false);
    }
  }, [isOnline, sendNow, refetch]);

  const handleSaveMark = useCallback(
    async (payload: { completedOn: string; note: string; photoUris: string[] }) => {
      if (!markItem) return;
      const target = markItem;
      setMarkItem(null);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      await add({
        communityId,
        windowId: target.window.id,
        serviceName: target.service.name,
        completedOn: payload.completedOn,
        note: payload.note,
        photoUris: payload.photoUris,
      });
    },
    [markItem, add, communityId],
  );

  const handleUndoCompletion = useCallback(
    async (completionId: string) => {
      await undoCompletion(completionId);
      await queryClient.invalidateQueries({ queryKey: scheduleKey(communityId) });
      showQueueToast({ message: 'Completion undone', tone: 'success' });
    },
    [queryClient, communityId, showQueueToast],
  );

  const handleRemovePending = useCallback(
    async (entryId: string) => {
      await remove(entryId);
      showQueueToast({ message: 'Mark removed', tone: 'success' });
    },
    [remove, showQueueToast],
  );

  const handleToastUndo = useCallback(async () => {
    if (!queueToast) return;
    const { undoEntryId, undoCompletionId, communityId: toastCommunityId } = queueToast;
    const targetCommunityId = toastCommunityId ?? communityId;
    dismissQueueToast();

    // If still in queue, remove from queue; otherwise call server undo if we have completionId
    if (undoEntryId && communityPending.some(e => e.id === undoEntryId)) {
      await remove(undoEntryId);
      showQueueToast({ message: 'Mark removed', tone: 'success' });
      return;
    }
    if (undoCompletionId) {
      try {
        await undoCompletion(undoCompletionId);
        await queryClient.invalidateQueries({ queryKey: scheduleKey(targetCommunityId) });
        showQueueToast({ message: 'Completion undone', tone: 'success' });
      } catch (err: unknown) {
        showQueueToast({
          message: err instanceof Error ? err.message : 'Could not undo completion',
          tone: 'error',
        });
      }
    }
  }, [queueToast, dismissQueueToast, communityPending, remove, queryClient, communityId, showQueueToast]);

  // Keep open ServiceSheet synced with latest grouped data
  const liveSheetItem = useMemo(() => {
    if (!sheetItem || !grouped) return sheetItem;
    const all = [
      ...grouped.need.late,
      ...grouped.need.open,
      ...grouped.up.inSeason,
      ...grouped.up.upcoming,
      ...grouped.done,
    ];
    return all.find(r => r.window.id === sheetItem.window.id) ?? sheetItem;
  }, [sheetItem, grouped]);

  // Loading skeleton (only when no cached data)
  if (isLoading && !data) {
    return (
      <View style={styles.container}>
        <ScrollView contentContainerStyle={styles.scrollContent}>
          <View style={styles.skeletonSummary} />
          <View style={styles.skeletonTabs} />
          <View style={styles.skeletonRow} />
          <View style={styles.skeletonRow} />
          <View style={styles.skeletonRow} />
        </ScrollView>
      </View>
    );
  }

  // Error state (not offline, no cached data)
  if (isError && !data && isOnline) {
    return (
      <View style={styles.container}>
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />}
        >
          <View style={styles.emptyCard}>
            <View style={[styles.emptyIconBox, { backgroundColor: '#fee2e2' }]}>
              <Ionicons name="alert-circle-outline" size={26} color="#b91c1c" />
            </View>
            <Text style={styles.emptyTitle}>Couldn't load the schedule.</Text>
            <TouchableOpacity style={styles.retryBtn} onPress={() => refetch()} activeOpacity={0.8}>
              <Text style={styles.retryBtnText}>Try again</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </View>
    );
  }

  // No contract state
  if (!activeContract || !grouped) {
    return (
      <View style={styles.container}>
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />}
        >
          <View style={styles.emptyCard} testID="schedule-no-contract">
            <View style={styles.emptyIconBox}>
              <Ionicons name="sunny-outline" size={26} color="#1da393" />
            </View>
            <Text style={styles.emptyTitle}>No contract schedule yet</Text>
            <Text style={styles.emptyBody}>
              The office hasn't entered this property's contract. Services show here once it's set up.
            </Text>
          </View>
        </ScrollView>
      </View>
    );
  }

  const needCount = grouped.need.late.length + grouped.need.open.length;
  const upCount = grouped.up.inSeason.length + grouped.up.upcoming.length;
  const doneListCount = grouped.done.length;
  const companyName = activeContract.company?.name ?? 'your contractor';

  return (
    <View style={styles.container}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />}
        showsVerticalScrollIndicator={false}
      >
        {!isOnline && (
          <View style={styles.offlineBanner} testID="schedule-offline-banner">
            <Ionicons name="cloud-offline-outline" size={18} color="#92400e" />
            <Text style={styles.offlineBannerText}>
              <Text style={styles.bold}>You're offline.</Text> Marks are saved on this phone and
              sent when you have signal.
              {waitingCount > 0 ? (
                <Text style={styles.bold}> {waitingCount} waiting to send.</Text>
              ) : null}
            </Text>
          </View>
        )}

        {problemEntries.map(entry => (
          <View key={entry.id} style={styles.problemBanner} testID={`schedule-problem-${entry.id}`}>
            <Ionicons name="alert-circle" size={18} color="#b91c1c" />
            <View style={styles.problemContent}>
              <Text style={styles.problemTitle}>{entry.serviceName}</Text>
              <Text style={styles.problemMsg}>
                {entry.message || 'Your mark could not be sent.'}
              </Text>
              <View style={styles.problemActions}>
                {entry.state === 'failed' && (
                  <TouchableOpacity
                    style={styles.problemRetryBtn}
                    onPress={() => void retry(entry.id)}
                  >
                    <Text style={styles.problemRetryText}>Retry</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={styles.problemRemoveBtn}
                  onPress={() => void handleRemovePending(entry.id)}
                >
                  <Text style={styles.problemRemoveText}>Remove this mark</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        ))}

        {hoa && (
          <View style={styles.hoaBanner} testID="schedule-hoa-banner">
            <Ionicons name="eye-outline" size={18} color="#41506a" />
            <Text style={styles.hoaBannerText}>
              Your contract schedule with {companyName}.{' '}
              {isBoard ? 'Read-only.' : 'To ask about a service, send a request.'}
            </Text>
          </View>
        )}

        <SummaryCard
          contracts={contracts}
          selectedContractId={activeContract.id}
          onSelectContract={setSelectedContractId}
          doneCount={grouped.summary.doneCount}
          countedTotal={grouped.summary.countedTotal}
          openCount={grouped.summary.openCount}
          lateCount={grouped.summary.lateCount}
          isHoa={hoa}
        />

        <ListTabs
          activeTab={activeTab}
          onChange={setActiveTab}
          needCount={needCount}
          hasLate={grouped.need.late.length > 0}
          upCount={upCount}
          doneCount={doneListCount}
          isHoa={hoa}
        />

        {activeTab === 'need' && (
          needCount === 0 ? (
            <View style={styles.emptyCard}>
              <View style={styles.emptyIconBox}>
                <Ionicons name="sunny-outline" size={26} color="#1da393" />
              </View>
              <Text style={styles.emptyTitle}>All caught up</Text>
              <Text style={styles.emptyBody}>Nothing is open at this property right now.</Text>
            </View>
          ) : (
            <View>
              {grouped.need.late.length > 0 && (
                <View style={styles.groupBlock}>
                  <GroupHeader
                    label={hoa ? 'PAST ITS WINDOW' : 'OVERDUE'}
                    dotColor={hoa ? '#f59e0b' : '#ef4444'}
                    count={grouped.need.late.length}
                  />
                  {grouped.need.late.map(item => (
                    <ServiceRow
                      key={item.window.id}
                      item={item}
                      today={today}
                      role={role}
                      canMark={effectiveCanMark}
                      showCheckButton
                      currentUserName={user?.displayName}
                      onPress={() => setSheetItem(item)}
                      onMarkDone={() => setMarkItem(item)}
                    />
                  ))}
                </View>
              )}

              {grouped.need.open.length > 0 && (
                <View style={styles.groupBlock}>
                  <GroupHeader
                    label={hoa ? 'NOW' : 'OPEN NOW'}
                    dotColor="#25C1AC"
                    count={grouped.need.open.length}
                  />
                  {grouped.need.open.map(item => (
                    <ServiceRow
                      key={item.window.id}
                      item={item}
                      today={today}
                      role={role}
                      canMark={effectiveCanMark}
                      showCheckButton
                      currentUserName={user?.displayName}
                      onPress={() => setSheetItem(item)}
                      onMarkDone={() => setMarkItem(item)}
                    />
                  ))}
                </View>
              )}

              {effectiveCanMark && (
                <Text style={styles.hint}>
                  Tap ✓ to mark a service done · tap the card for details
                </Text>
              )}
            </View>
          )
        )}

        {activeTab === 'up' && (
          upCount === 0 ? (
            <View style={styles.emptyCard}>
              <View style={styles.emptyIconBox}>
                <Ionicons name="sunny-outline" size={26} color="#1da393" />
              </View>
              <Text style={styles.emptyTitle}>Nothing coming up</Text>
              <Text style={styles.emptyBody}>No upcoming windows in this contract year.</Text>
            </View>
          ) : (
            <View>
              {grouped.up.inSeason.length > 0 && (
                <View style={styles.groupBlock}>
                  <GroupHeader
                    label="IN SEASON"
                    dotColor="#6366f1"
                    count={grouped.up.inSeason.length}
                  />
                  {grouped.up.inSeason.map(item => (
                    <ServiceRow
                      key={item.window.id}
                      item={item}
                      today={today}
                      role={role}
                      canMark={effectiveCanMark}
                      showCheckButton={false}
                      currentUserName={user?.displayName}
                      onPress={() => setSheetItem(item)}
                      onMarkDone={() => setMarkItem(item)}
                    />
                  ))}
                </View>
              )}

              {grouped.up.upcoming.length > 0 && (
                <View style={styles.groupBlock}>
                  <GroupHeader
                    label="COMING UP"
                    dotColor="#9ca3af"
                    count={grouped.up.upcoming.length}
                  />
                  {grouped.up.upcoming.map(item => (
                    <ServiceRow
                      key={item.window.id}
                      item={item}
                      today={today}
                      role={role}
                      canMark={effectiveCanMark}
                      showCheckButton={false}
                      currentUserName={user?.displayName}
                      onPress={() => setSheetItem(item)}
                      onMarkDone={() => setMarkItem(item)}
                    />
                  ))}
                </View>
              )}
            </View>
          )
        )}

        {activeTab === 'done' && (
          doneListCount === 0 ? (
            <View style={styles.emptyCard}>
              <View style={styles.emptyIconBox}>
                <Ionicons name="checkmark" size={26} color="#1da393" />
              </View>
              <Text style={styles.emptyTitle}>Nothing marked done yet</Text>
              <Text style={styles.emptyBody}>
                Completed services show here with their date and photos.
              </Text>
            </View>
          ) : (
            <View style={styles.groupBlock}>
              <GroupHeader
                label="DONE THIS CONTRACT YEAR"
                dotColor="#10b981"
                count={doneListCount}
              />
              {grouped.done.map(item => (
                <ServiceRow
                  key={item.window.id}
                  item={item}
                  today={today}
                  role={role}
                  canMark={effectiveCanMark}
                  showCheckButton={false}
                  currentUserName={user?.displayName}
                  onPress={() => setSheetItem(item)}
                  onMarkDone={() => setMarkItem(item)}
                />
              ))}
            </View>
          )
        )}
      </ScrollView>

      <ServiceSheet
        visible={!!liveSheetItem}
        item={liveSheetItem}
        contract={activeContract}
        today={today}
        role={role}
        canMark={effectiveCanMark}
        currentUserName={user?.displayName}
        pendingByWindow={pendingByWindow}
        onClose={() => setSheetItem(null)}
        onMarkDone={(item) => {
          setSheetItem(null);
          setMarkItem(item);
        }}
        onUndoCompletion={handleUndoCompletion}
        onRemovePending={handleRemovePending}
        onRetryPending={retry}
      />

      <MarkDoneSheet
        visible={!!markItem}
        item={markItem}
        today={today}
        isOnline={isOnline}
        onClose={() => setMarkItem(null)}
        onSave={handleSaveMark}
      />

      <ScheduleToast
        toast={queueToast}
        onUndo={queueToast?.undoEntryId || queueToast?.undoCompletionId ? handleToastUndo : undefined}
        onDismiss={dismissQueueToast}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f5f7fa',
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 110,
  },
  groupBlock: {
    marginBottom: 10,
  },
  hint: {
    fontSize: 12,
    color: '#7a869a',
    textAlign: 'center',
    marginTop: 2,
    marginBottom: 14,
  },
  offlineBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#fff8eb',
    borderWidth: 1,
    borderColor: '#fbe3b0',
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 14,
    marginBottom: 12,
  },
  offlineBannerText: {
    flex: 1,
    fontSize: 13,
    color: '#92400e',
    lineHeight: 18,
  },
  bold: {
    fontWeight: '700',
  },
  problemBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 14,
    marginBottom: 12,
  },
  problemContent: {
    flex: 1,
  },
  problemTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#991b1b',
  },
  problemMsg: {
    fontSize: 13,
    color: '#b91c1c',
    marginTop: 2,
    lineHeight: 18,
  },
  problemActions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 8,
  },
  problemRetryBtn: {
    backgroundColor: '#0C1D31',
    borderRadius: 8,
    paddingHorizontal: 12,
    minHeight: 34,
    justifyContent: 'center',
  },
  problemRetryText: {
    color: '#fff',
    fontSize: 12.5,
    fontWeight: '600',
  },
  problemRemoveBtn: {
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#fecaca',
    borderRadius: 8,
    paddingHorizontal: 12,
    minHeight: 34,
    justifyContent: 'center',
  },
  problemRemoveText: {
    color: '#b91c1c',
    fontSize: 12.5,
    fontWeight: '600',
  },
  hoaBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#fff',
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 14,
    marginBottom: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(12,29,49,0.06)',
    shadowColor: '#0C1D31',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 4,
    elevation: 1,
  },
  hoaBannerText: {
    flex: 1,
    fontSize: 13,
    color: '#41506a',
    lineHeight: 18,
  },
  emptyCard: {
    backgroundColor: '#fff',
    borderRadius: 18,
    paddingVertical: 30,
    paddingHorizontal: 20,
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(12,29,49,0.045)',
    marginTop: 4,
  },
  emptyIconBox: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: '#e6f8f5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0C1D31',
    marginTop: 12,
    textAlign: 'center',
  },
  emptyBody: {
    fontSize: 14,
    color: '#7a869a',
    marginTop: 6,
    textAlign: 'center',
    lineHeight: 20,
  },
  retryBtn: {
    marginTop: 14,
    backgroundColor: '#0C1D31',
    borderRadius: 12,
    paddingHorizontal: 18,
    minHeight: 44,
    justifyContent: 'center',
  },
  retryBtnText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
  },
  skeletonSummary: {
    height: 112,
    borderRadius: 20,
    backgroundColor: '#e4e9f0',
    marginBottom: 16,
  },
  skeletonTabs: {
    height: 44,
    borderRadius: 10,
    backgroundColor: '#e9eef4',
    marginBottom: 14,
  },
  skeletonRow: {
    height: 70,
    borderRadius: 16,
    backgroundColor: '#eef2f6',
    marginBottom: 8,
  },
});
