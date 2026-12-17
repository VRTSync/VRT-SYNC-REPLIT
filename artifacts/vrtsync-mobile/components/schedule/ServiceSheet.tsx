import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  Modal,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Animated,
  Image,
  ActivityIndicator,
  Pressable,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { getApiUrl } from '@/lib/query-client';
import {
  listPhotos,
  photosKey,
  type ScheduleContract,
  type ScheduleWindow,
  type WindowState,
} from '@/lib/schedule/api';
import {
  diffDays,
  formatShortDate,
  formatShortRange,
  getCategoryLabel,
  getInSeasonKindTag,
  isHoaRole,
  type PendingScheduleMarkLike,
  type ScheduleRowItem,
} from '@/lib/schedule/model';
import { CategoryTile } from './CategoryTile';

interface ServiceSheetProps {
  visible: boolean;
  item: ScheduleRowItem | null;
  contract: ScheduleContract | null;
  today: string;
  role: string | undefined | null;
  canMark: boolean;
  currentUserName?: string;
  pendingByWindow: Map<string, PendingScheduleMarkLike>;
  onClose: () => void;
  onMarkDone: (item: ScheduleRowItem) => void;
  onUndoCompletion: (completionId: string) => Promise<void>;
  onRemovePending: (entryId: string) => Promise<void>;
  onRetryPending: (entryId: string) => Promise<void>;
}

function resolvePhotoUrl(url: string): string {
  if (/^https?:\/\//i.test(url) || url.startsWith('file://') || url.startsWith('data:')) {
    return url;
  }
  try {
    return new URL(url, getApiUrl()).toString();
  } catch {
    return url;
  }
}

function getStatusPillProps(
  state: WindowState,
  isHoa: boolean,
  isPendingWaiting: boolean,
  isHoaGraceEnded: boolean,
  kind: string,
  startDate: string,
): { label: string; bg: string; color: string } {
  if (isPendingWaiting) {
    return { label: 'Waiting to send', bg: '#fef3c7', color: '#92400e' };
  }
  if (state === 'done') {
    return { label: 'Done', bg: '#d1fae5', color: '#047857' };
  }
  if (state === 'overdue') {
    if (isHoa) {
      if (isHoaGraceEnded) {
        return { label: 'Window ended', bg: '#f0f2f5', color: '#6b7280' };
      }
      return { label: 'Past its window', bg: '#fef3c7', color: '#92400e' };
    }
    return { label: 'Overdue', bg: '#fee2e2', color: '#b91c1c' };
  }
  if (state === 'open') {
    return { label: 'Open now', bg: '#ccf3ed', color: '#0f766e' };
  }
  if (state === 'in_season') {
    return { label: getInSeasonKindTag(kind), bg: '#e0e7ff', color: '#3730a3' };
  }
  if (state === 'upcoming') {
    return { label: `Opens ${formatShortDate(startDate)}`, bg: '#f0f2f5', color: '#6b7280' };
  }
  return { label: 'Past', bg: '#f0f2f5', color: '#6b7280' };
}

function getDotColor(state: WindowState, isHoa: boolean): string {
  if (state === 'done') return '#10b981';
  if (state === 'overdue') return isHoa ? '#f59e0b' : '#ef4444';
  if (state === 'open') return '#25C1AC';
  return '#d1d5db';
}

export default function ServiceSheet({
  visible,
  item,
  contract,
  today,
  role,
  canMark,
  currentUserName,
  pendingByWindow,
  onClose,
  onMarkDone,
  onUndoCompletion,
  onRemovePending,
  onRetryPending,
}: ServiceSheetProps) {
  const slideY = useRef(new Animated.Value(40)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  const [undoAsk, setUndoAsk] = useState(false);
  const [undoBusy, setUndoBusy] = useState(false);
  const [undoError, setUndoError] = useState<string | null>(null);
  const [fullScreenPhoto, setFullScreenPhoto] = useState<string | null>(null);

  useEffect(() => {
    if (visible) {
      setUndoAsk(false);
      setUndoBusy(false);
      setUndoError(null);
      slideY.setValue(40);
      opacity.setValue(0);
      Animated.parallel([
        Animated.timing(slideY, { toValue: 0, duration: 280, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 1, duration: 220, useNativeDriver: true }),
      ]).start();
    }
  }, [visible, item?.window.id, slideY, opacity]);

  const completion = item?.window.completion ?? null;
  const completionId = completion?.id ?? null;
  const serverPhotoCount = completion?.photoCount ?? 0;

  const { data: serverPhotos, isLoading: photosLoading } = useQuery({
    queryKey: completionId ? photosKey(completionId) : ['schedule-photos', 'none'],
    queryFn: ({ signal }) => listPhotos(completionId!, signal),
    enabled: visible && !!completionId && serverPhotoCount > 0,
  });

  if (!item) return null;

  const { service, window: win, effectiveState, pendingMark, isHoaGraceEnded } = item;
  const hoa = isHoaRole(role);
  const isBoard = role === 'hoa_member';
  const isPendingWaiting =
    !!pendingMark && (pendingMark.state === 'queued' || pendingMark.state === 'sending');
  const isPendingConflict = pendingMark?.state === 'conflict';
  const isPendingFailed = pendingMark?.state === 'failed';

  const statusPill = getStatusPillProps(
    effectiveState,
    hoa,
    isPendingWaiting,
    isHoaGraceEnded,
    service.kind,
    win.startDate,
  );

  const visibleWindows = service.windows.filter(w => w.state !== 'past');
  const totalWindows = visibleWindows.length || service.windows.length;
  const windowLabel =
    service.kind === 'counted'
      ? `Window ${win.seq} of ${totalWindows}`
      : getInSeasonKindTag(service.kind);

  const companyName = contract?.company?.name ?? 'Your contractor';
  const canShowMarkBtn =
    canMark && (effectiveState === 'open' || effectiveState === 'overdue');

  const handleConfirmUndo = async () => {
    setUndoBusy(true);
    setUndoError(null);
    try {
      if (isPendingWaiting && pendingMark) {
        await onRemovePending(pendingMark.id);
        onClose();
      } else if (completion) {
        await onUndoCompletion(completion.id);
        onClose();
      }
    } catch (err: unknown) {
      setUndoError(err instanceof Error ? err.message : 'Could not undo completion.');
    } finally {
      setUndoBusy(false);
    }
  };

  const renderTimelineWindow = (w: ScheduleWindow, idx: number) => {
    const wPending = pendingByWindow.get(w.id);
    const wPendingWaiting =
      !!wPending && (wPending.state === 'queued' || wPending.state === 'sending');
    const wEffState: WindowState = wPendingWaiting ? 'done' : w.state;
    const isCurrent = w.id === win.id;
    const wIsHoaGraceEnded = hoa && wEffState === 'overdue' && diffDays(w.endDate, today) < 7;
    const wPill = getStatusPillProps(
      wEffState,
      hoa,
      wPendingWaiting,
      wIsHoaGraceEnded,
      service.kind,
      w.startDate,
    );

    let sub = isCurrent ? 'This window' : `Window ${w.seq}`;
    if (wPendingWaiting && wPending) {
      sub = `Saved ${formatShortDate(wPending.completedOn)}${currentUserName ? ` by ${currentUserName}` : ''}`;
    } else if (w.completion) {
      sub = `Done ${formatShortDate(w.completion.completedOn)} by ${w.completion.completedBy.name}`;
    }

    return (
      <View key={w.id} style={[styles.tlRow, isCurrent && styles.tlRowCurrent]}>
        {idx > 0 && <View style={styles.tlLine} />}
        <View style={[styles.tlDot, { backgroundColor: getDotColor(wEffState, hoa) }]} />
        <View style={styles.tlTextWrap}>
          <Text style={styles.tlDates}>{formatShortRange(w.startDate, w.endDate)}</Text>
          <Text style={styles.tlSub}>{sub}</Text>
        </View>
        <View style={[styles.pill, { backgroundColor: wPill.bg }]}>
          <Text style={[styles.pillText, { color: wPill.color }]}>{wPill.label}</Text>
        </View>
      </View>
    );
  };

  return (
    <>
      <Modal
        visible={visible}
        transparent
        animationType="none"
        statusBarTranslucent
        onRequestClose={onClose}
      >
        <Pressable style={styles.scrim} onPress={onClose}>
          <Animated.View
            style={[
              styles.sheet,
              { opacity, transform: [{ translateY: slideY }] },
            ]}
          >
            <Pressable style={styles.sheetInner} onPress={(e) => e.stopPropagation()}>
              <View style={styles.grab} />

              <View style={styles.header}>
                <CategoryTile category={service.category} />
                <View style={styles.headerText}>
                  <Text style={styles.headerTitle} numberOfLines={2}>
                    {service.name}
                  </Text>
                  <View style={styles.headerSubRow}>
                    <Text style={styles.headerSub}>
                      {getCategoryLabel(service.category)} · {windowLabel}
                    </Text>
                    <View style={[styles.pill, { backgroundColor: statusPill.bg }]}>
                      <Text style={[styles.pillText, { color: statusPill.color }]}>
                        {statusPill.label}
                      </Text>
                    </View>
                  </View>
                </View>
              </View>

              <ScrollView
                style={styles.body}
                contentContainerStyle={styles.bodyContent}
                showsVerticalScrollIndicator={false}
              >
                {(service.includedText || service.description) && (
                  <>
                    <Text style={[styles.sectionLabel, { marginTop: 2 }]}>INCLUDED</Text>
                    <View style={styles.includedBox}>
                      <Text style={styles.includedText}>
                        {service.includedText || service.description}
                      </Text>
                    </View>
                  </>
                )}

                {visibleWindows.length > 0 && (
                  <>
                    <Text style={styles.sectionLabel}>WINDOWS THIS CONTRACT YEAR</Text>
                    <View style={styles.timeline}>
                      {visibleWindows.map((w, idx) => renderTimelineWindow(w, idx))}
                    </View>
                  </>
                )}

                {(isPendingConflict || isPendingFailed) && pendingMark && (
                  <View style={styles.alertBox}>
                    <View style={styles.alertHeader}>
                      <Ionicons name="alert-circle" size={18} color="#b91c1c" />
                      <Text style={styles.alertTitle}>
                        {isPendingConflict ? 'Already marked done' : "Couldn't send mark"}
                      </Text>
                    </View>
                    <Text style={styles.alertMsg}>
                      {pendingMark.message || 'This queued mark could not be saved.'}
                    </Text>
                    <View style={styles.alertActions}>
                      {isPendingFailed && (
                        <TouchableOpacity
                          style={styles.alertRetryBtn}
                          onPress={async () => {
                            await onRetryPending(pendingMark.id);
                            onClose();
                          }}
                        >
                          <Text style={styles.alertRetryText}>Retry</Text>
                        </TouchableOpacity>
                      )}
                      <TouchableOpacity
                        style={styles.alertRemoveBtn}
                        onPress={async () => {
                          await onRemovePending(pendingMark.id);
                          onClose();
                        }}
                      >
                        <Text style={styles.alertRemoveText}>Remove this mark</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                )}

                {isPendingWaiting && pendingMark && (
                  <>
                    <View style={styles.amberBanner}>
                      <Ionicons name="time-outline" size={18} color="#92400e" />
                      <Text style={styles.amberBannerText}>
                        <Text style={styles.bold}>Waiting to send.</Text> Saved on this phone; it
                        sends by itself when you have signal.
                      </Text>
                    </View>

                    <Text style={styles.sectionLabel}>COMPLETED</Text>
                    <View style={styles.doneCard}>
                      <CategoryTile category={service.category} variant="done" />
                      <View style={styles.doneCardText}>
                        <Text style={styles.doneCardTitle}>
                          Done {formatShortDate(pendingMark.completedOn)}
                        </Text>
                        <Text style={styles.doneCardSub}>
                          by {currentUserName || 'You'} · {companyName}
                        </Text>
                      </View>
                    </View>

                    {!!pendingMark.note && (
                      <View style={styles.kvRow}>
                        <Text style={styles.kvKey}>Note</Text>
                        <Text style={styles.kvVal}>{pendingMark.note}</Text>
                      </View>
                    )}

                    {pendingMark.photos.length > 0 && (
                      <>
                        <Text style={styles.sectionLabel}>PHOTOS</Text>
                        <View style={styles.photoRow}>
                          {pendingMark.photos.map(p => (
                            <TouchableOpacity
                              key={p.key}
                              onPress={() => setFullScreenPhoto(p.localUri)}
                              activeOpacity={0.85}
                            >
                              <Image source={{ uri: p.localUri }} style={styles.photoThumb} />
                            </TouchableOpacity>
                          ))}
                        </View>
                      </>
                    )}

                    {undoAsk ? (
                      <View style={styles.confirmBox}>
                        <Text style={styles.confirmText}>
                          <Text style={styles.bold}>Remove this mark? </Text>
                          It hasn't been sent yet, so it is removed from this phone. The window goes
                          back to {win.state === 'overdue' ? 'overdue' : 'open'}.
                        </Text>
                        {undoError && <Text style={styles.undoErrText}>{undoError}</Text>}
                        <View style={styles.confirmBtns}>
                          <TouchableOpacity
                            style={styles.confirmRedBtn}
                            onPress={handleConfirmUndo}
                            disabled={undoBusy}
                          >
                            <Text style={styles.confirmRedText}>
                              {undoBusy ? 'Removing...' : 'Remove this mark'}
                            </Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            style={styles.confirmKeepBtn}
                            onPress={() => setUndoAsk(false)}
                            disabled={undoBusy}
                          >
                            <Text style={styles.confirmKeepText}>Keep</Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    ) : (
                      <TouchableOpacity
                        style={styles.undoLinkBtn}
                        onPress={() => setUndoAsk(true)}
                      >
                        <Text style={styles.undoLinkText}>Remove this mark</Text>
                      </TouchableOpacity>
                    )}
                  </>
                )}

                {!isPendingWaiting && completion && (
                  <>
                    <Text style={styles.sectionLabel}>COMPLETED</Text>
                    <View style={styles.doneCard}>
                      <CategoryTile category={service.category} variant="done" />
                      <View style={styles.doneCardText}>
                        <Text style={styles.doneCardTitle}>
                          Done {formatShortDate(completion.completedOn)}
                        </Text>
                        <Text style={styles.doneCardSub}>
                          by {completion.completedBy.name} · {companyName}
                        </Text>
                      </View>
                    </View>

                    {!!completion.note && (
                      <View style={styles.kvRow}>
                        <Text style={styles.kvKey}>Note</Text>
                        <Text style={styles.kvVal}>{completion.note}</Text>
                      </View>
                    )}

                    {serverPhotoCount > 0 && (
                      <>
                        <Text style={styles.sectionLabel}>PHOTOS</Text>
                        {photosLoading ? (
                          <ActivityIndicator size="small" color="#25C1AC" style={{ alignSelf: 'flex-start', marginVertical: 8 }} />
                        ) : serverPhotos && serverPhotos.length > 0 ? (
                          <View style={styles.photoRow}>
                            {serverPhotos.map(p => {
                              const resolved = resolvePhotoUrl(p.url);
                              return (
                                <TouchableOpacity
                                  key={p.id}
                                  onPress={() => setFullScreenPhoto(resolved)}
                                  activeOpacity={0.85}
                                >
                                  <Image source={{ uri: resolved }} style={styles.photoThumb} />
                                </TouchableOpacity>
                              );
                            })}
                          </View>
                        ) : (
                          <Text style={styles.photoFallback}>
                            {serverPhotoCount} {serverPhotoCount === 1 ? 'photo' : 'photos'} attached
                          </Text>
                        )}
                      </>
                    )}

                    {completion.canUndo && (
                      undoAsk ? (
                        <View style={styles.confirmBox}>
                          <Text style={styles.confirmText}>
                            <Text style={styles.bold}>Undo this completion? </Text>
                            The window goes back to open or overdue.
                          </Text>
                          {undoError && <Text style={styles.undoErrText}>{undoError}</Text>}
                          <View style={styles.confirmBtns}>
                            <TouchableOpacity
                              style={styles.confirmRedBtn}
                              onPress={handleConfirmUndo}
                              disabled={undoBusy}
                              testID="schedule-undo-confirm"
                            >
                              <Text style={styles.confirmRedText}>
                                {undoBusy ? 'Undoing...' : 'Undo'}
                              </Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={styles.confirmKeepBtn}
                              onPress={() => setUndoAsk(false)}
                              disabled={undoBusy}
                            >
                              <Text style={styles.confirmKeepText}>Keep</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      ) : (
                        <TouchableOpacity
                          style={styles.undoLinkBtn}
                          onPress={() => setUndoAsk(true)}
                          testID="schedule-undo-btn"
                        >
                          <Text style={styles.undoLinkText}>Undo</Text>
                        </TouchableOpacity>
                      )
                    )}
                  </>
                )}

                {!canMark && (effectiveState === 'open' || effectiveState === 'overdue') && (
                  <Text style={styles.readOnlyNote}>
                    {isBoard
                      ? 'Read-only.'
                      : `${companyName} marks this done when the work is finished.`}
                  </Text>
                )}
              </ScrollView>

              <View style={styles.footer}>
                {canShowMarkBtn && (
                  <TouchableOpacity
                    activeOpacity={0.85}
                    onPress={() => onMarkDone(item)}
                    style={styles.primaryBtnWrap}
                    testID="service-sheet-mark-done"
                  >
                    <LinearGradient
                      colors={['#25C1AC', '#1da393']}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 1 }}
                      style={styles.primaryBtn}
                    >
                      <Ionicons name="checkmark" size={20} color="#fff" />
                      <Text style={styles.primaryBtnText}>Mark done</Text>
                    </LinearGradient>
                  </TouchableOpacity>
                )}

                <TouchableOpacity
                  style={styles.closeBtn}
                  onPress={onClose}
                  activeOpacity={0.7}
                  testID="service-sheet-close"
                >
                  <Text style={styles.closeBtnText}>Close</Text>
                </TouchableOpacity>
              </View>
            </Pressable>
          </Animated.View>
        </Pressable>
      </Modal>

      <Modal
        visible={!!fullScreenPhoto}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setFullScreenPhoto(null)}
      >
        <View style={styles.lightbox}>
          <TouchableOpacity
            style={styles.lightboxClose}
            onPress={() => setFullScreenPhoto(null)}
            accessibilityLabel="Close photo"
          >
            <Ionicons name="close" size={26} color="#fff" />
          </TouchableOpacity>
          {fullScreenPhoto && (
            <Image
              source={{ uri: fullScreenPhoto }}
              style={styles.lightboxImg}
              resizeMode="contain"
            />
          )}
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  scrim: {
    flex: 1,
    backgroundColor: 'rgba(8,20,36,0.45)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#fff',
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    maxHeight: '88%',
    shadowColor: '#081424',
    shadowOffset: { width: 0, height: -10 },
    shadowOpacity: 0.18,
    shadowRadius: 24,
    elevation: 16,
  },
  sheetInner: {
    maxHeight: '100%',
  },
  grab: {
    width: 36,
    height: 5,
    borderRadius: 3,
    backgroundColor: '#d5dbe3',
    alignSelf: 'center',
    marginTop: 9,
    marginBottom: 6,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 20,
    paddingTop: 6,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#e8ecf2',
  },
  headerText: {
    flex: 1,
  },
  headerTitle: {
    fontSize: 19,
    fontWeight: '700',
    color: '#0C1D31',
    letterSpacing: -0.3,
  },
  headerSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 3,
  },
  headerSub: {
    fontSize: 13,
    color: '#7a869a',
  },
  pill: {
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  pillText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  body: {
    flexGrow: 0,
  },
  bodyContent: {
    paddingHorizontal: 20,
    paddingVertical: 14,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.9,
    color: '#7a869a',
    marginTop: 18,
    marginBottom: 8,
  },
  includedBox: {
    backgroundColor: '#f3f6f9',
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  includedText: {
    fontSize: 14,
    color: '#41506a',
    lineHeight: 20,
  },
  timeline: {
    paddingLeft: 4,
  },
  tlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 7,
    position: 'relative',
  },
  tlRowCurrent: {
    backgroundColor: '#f3f6f9',
    borderRadius: 12,
    marginHorizontal: -10,
    paddingHorizontal: 10,
  },
  tlLine: {
    position: 'absolute',
    left: 8,
    top: -12,
    height: 24,
    width: 2,
    backgroundColor: '#e8ecf2',
  },
  tlDot: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 3,
    borderColor: '#fff',
  },
  tlTextWrap: {
    flex: 1,
  },
  tlDates: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0C1D31',
  },
  tlSub: {
    fontSize: 12,
    color: '#7a869a',
    fontWeight: '500',
    marginTop: 1,
  },
  amberBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: '#fff8eb',
    borderWidth: 1,
    borderColor: '#fbe3b0',
    borderRadius: 14,
    padding: 12,
    marginTop: 14,
  },
  amberBannerText: {
    flex: 1,
    fontSize: 13,
    color: '#92400e',
    lineHeight: 18,
  },
  bold: {
    fontWeight: '700',
  },
  alertBox: {
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
    borderRadius: 14,
    padding: 12,
    marginTop: 14,
  },
  alertHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  alertTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#b91c1c',
  },
  alertMsg: {
    fontSize: 13,
    color: '#991b1b',
    marginTop: 4,
    lineHeight: 18,
  },
  alertActions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
  },
  alertRetryBtn: {
    backgroundColor: '#0C1D31',
    borderRadius: 10,
    paddingHorizontal: 14,
    minHeight: 36,
    justifyContent: 'center',
  },
  alertRetryText: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '600',
  },
  alertRemoveBtn: {
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#fecaca',
    borderRadius: 10,
    paddingHorizontal: 14,
    minHeight: 36,
    justifyContent: 'center',
  },
  alertRemoveText: {
    color: '#b91c1c',
    fontSize: 13,
    fontWeight: '600',
  },
  doneCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#effcf5',
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  doneCardText: {
    flex: 1,
  },
  doneCardTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: '#065f46',
  },
  doneCardSub: {
    fontSize: 12.5,
    color: '#3f7a63',
    marginTop: 2,
  },
  kvRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: '#e8ecf2',
    marginTop: 10,
  },
  kvKey: {
    fontSize: 14,
    color: '#7a869a',
  },
  kvVal: {
    fontSize: 14,
    color: '#0C1D31',
    flex: 1,
    textAlign: 'right',
  },
  photoRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  photoThumb: {
    width: 68,
    height: 68,
    borderRadius: 12,
    backgroundColor: '#f0f2f5',
  },
  photoFallback: {
    fontSize: 13,
    color: '#7a869a',
  },
  undoLinkBtn: {
    marginTop: 12,
    minHeight: 44,
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
  undoLinkText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#b91c1c',
  },
  confirmBox: {
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
    borderRadius: 12,
    padding: 12,
    marginTop: 12,
  },
  confirmText: {
    fontSize: 13.5,
    color: '#b91c1c',
    lineHeight: 19,
  },
  undoErrText: {
    fontSize: 12.5,
    color: '#991b1b',
    marginTop: 6,
    fontWeight: '600',
  },
  confirmBtns: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
  },
  confirmRedBtn: {
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#fecaca',
    borderRadius: 10,
    paddingHorizontal: 14,
    minHeight: 38,
    justifyContent: 'center',
  },
  confirmRedText: {
    color: '#b91c1c',
    fontSize: 13,
    fontWeight: '700',
  },
  confirmKeepBtn: {
    backgroundColor: '#f0f2f5',
    borderRadius: 10,
    paddingHorizontal: 14,
    minHeight: 38,
    justifyContent: 'center',
  },
  confirmKeepText: {
    color: '#0C1D31',
    fontSize: 13,
    fontWeight: '600',
  },
  readOnlyNote: {
    fontSize: 13,
    color: '#7a869a',
    marginTop: 14,
    lineHeight: 18,
  },
  footer: {
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 28,
    borderTopWidth: 1,
    borderTopColor: '#e8ecf2',
    gap: 6,
  },
  primaryBtnWrap: {
    borderRadius: 15,
    overflow: 'hidden',
  },
  primaryBtn: {
    minHeight: 52,
    borderRadius: 15,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryBtnText: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },
  closeBtn: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: {
    color: '#41506a',
    fontSize: 15,
    fontWeight: '600',
  },
  lightbox: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.92)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  lightboxClose: {
    position: 'absolute',
    top: 52,
    right: 20,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
  },
  lightboxImg: {
    width: '94%',
    height: '80%',
  },
});
