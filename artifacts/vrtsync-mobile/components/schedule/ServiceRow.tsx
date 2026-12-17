import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  getInSeasonKindTag,
  getRowStatusLine,
  type ScheduleRowItem,
} from '@/lib/schedule/model';
import { CategoryTile } from './CategoryTile';

export function GroupHeader({
  label,
  dotColor,
  count,
}: {
  label: string;
  dotColor: string;
  count: number;
}) {
  return (
    <View style={styles.groupHeader}>
      <View style={[styles.groupDot, { backgroundColor: dotColor }]} />
      <Text style={styles.groupLabel}>{label}</Text>
      <Text style={styles.groupCount}>{count}</Text>
    </View>
  );
}

interface ServiceRowProps {
  item: ScheduleRowItem;
  today: string;
  role: string | undefined | null;
  canMark: boolean;
  showCheckButton: boolean;
  currentUserName?: string;
  onPress: () => void;
  onMarkDone: () => void;
}

export default function ServiceRow({
  item,
  today,
  role,
  canMark,
  showCheckButton,
  currentUserName,
  onPress,
  onMarkDone,
}: ServiceRowProps) {
  const { service, window: win, effectiveState, pendingMark, isLate } = item;
  const isHoa = role === 'hoa_admin' || role === 'hoa_member';
  const statusLine = getRowStatusLine(item, today, role, currentUserName);

  const isPendingWaiting =
    !!pendingMark && (pendingMark.state === 'queued' || pendingMark.state === 'sending');
  const isPendingConflict = pendingMark?.state === 'conflict';
  const isPendingFailed = pendingMark?.state === 'failed';

  const photoCount = isPendingWaiting
    ? pendingMark.photos.length
    : win.completion?.photoCount ?? 0;

  const canQuickMark =
    showCheckButton &&
    canMark &&
    (effectiveState === 'open' || effectiveState === 'overdue');

  const tileVariant =
    effectiveState === 'done'
      ? 'done'
      : effectiveState === 'upcoming'
      ? 'date'
      : 'category';

  const accentColor =
    statusLine.accentTone === 'red'
      ? '#b91c1c'
      : statusLine.accentTone === 'amber'
      ? '#92400e'
      : '#0f766e';

  return (
    <TouchableOpacity
      style={styles.card}
      onPress={onPress}
      activeOpacity={0.8}
      accessibilityRole="button"
      testID={`schedule-row-${win.id}`}
    >
      {isLate && (
        <View
          style={[
            styles.lateBar,
            { backgroundColor: isHoa ? '#f59e0b' : '#ef4444' },
          ]}
        />
      )}

      <CategoryTile
        category={service.category}
        variant={tileVariant}
        startDate={win.startDate}
      />

      <View style={styles.content}>
        <Text style={styles.title} numberOfLines={2}>
          {service.name}
        </Text>

        <View style={styles.metaRow}>
          {effectiveState === 'in_season' && (
            <View style={[styles.tag, styles.tagRep]}>
              <Text style={styles.tagRepText}>{getInSeasonKindTag(service.kind)}</Text>
            </View>
          )}

          <Text style={styles.statusText}>
            {statusLine.accent ? (
              <Text style={[styles.statusAccent, { color: accentColor }]}>
                {statusLine.accent}
              </Text>
            ) : null}
            {statusLine.text}
          </Text>

          {canMark &&
            service.photoRequired &&
            (effectiveState === 'open' || effectiveState === 'overdue') && (
              <View style={[styles.tag, styles.tagPhoto]}>
                <Ionicons name="camera-outline" size={12} color="#2d4fb3" />
                <Text style={styles.tagPhotoText}>Photo required</Text>
              </View>
            )}

          {isPendingWaiting && (
            <View style={[styles.tag, styles.tagWait]}>
              <Ionicons name="time-outline" size={12} color="#8a5a00" />
              <Text style={styles.tagWaitText}>Waiting to send</Text>
            </View>
          )}

          {isPendingConflict && (
            <View style={[styles.tag, styles.tagConflict]}>
              <Ionicons name="alert-circle-outline" size={12} color="#b91c1c" />
              <Text style={styles.tagConflictText}>Already done</Text>
            </View>
          )}

          {isPendingFailed && (
            <View style={[styles.tag, styles.tagConflict]}>
              <Ionicons name="alert-circle-outline" size={12} color="#b91c1c" />
              <Text style={styles.tagConflictText}>Couldn't send</Text>
            </View>
          )}

          {effectiveState === 'done' && photoCount > 0 && (
            <View style={[styles.tag, styles.tagPhoto]}>
              <Ionicons name="camera-outline" size={12} color="#2d4fb3" />
              <Text style={styles.tagPhotoText}>{photoCount}</Text>
            </View>
          )}
        </View>
      </View>

      {canQuickMark ? (
        <TouchableOpacity
          style={styles.checkBtn}
          onPress={(e) => {
            e.stopPropagation();
            onMarkDone();
          }}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel={`Mark ${service.name} done`}
          testID={`schedule-check-${win.id}`}
        >
          <Ionicons name="checkmark" size={20} color="#1da393" />
        </TouchableOpacity>
      ) : (
        <Ionicons name="chevron-forward" size={18} color="#c3cad5" />
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  groupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
    marginBottom: 8,
    marginHorizontal: 4,
  },
  groupDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  groupLabel: {
    fontSize: 11.5,
    fontWeight: '800',
    letterSpacing: 0.9,
    textTransform: 'uppercase',
    color: '#41506a',
    flex: 1,
  },
  groupCount: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#7a869a',
    fontVariant: ['tabular-nums'],
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#fff',
    borderRadius: 16,
    paddingVertical: 11,
    paddingLeft: 12,
    paddingRight: 10,
    marginBottom: 8,
    position: 'relative',
    shadowColor: '#0C1D31',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 6,
    elevation: 1,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(12,29,49,0.045)',
  },
  lateBar: {
    position: 'absolute',
    left: 0,
    top: 14,
    bottom: 14,
    width: 3,
    borderTopRightRadius: 3,
    borderBottomRightRadius: 3,
  },
  content: {
    flex: 1,
  },
  title: {
    fontSize: 15.5,
    fontWeight: '600',
    color: '#0C1D31',
    letterSpacing: -0.15,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 5,
    marginTop: 3,
  },
  statusText: {
    fontSize: 12.5,
    color: '#7a869a',
    fontVariant: ['tabular-nums'],
  },
  statusAccent: {
    fontWeight: '700',
  },
  tag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 7,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  tagPhoto: {
    backgroundColor: '#eef4ff',
  },
  tagPhotoText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#2d4fb3',
    fontVariant: ['tabular-nums'],
  },
  tagWait: {
    backgroundColor: '#fff4dc',
  },
  tagWaitText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#8a5a00',
  },
  tagConflict: {
    backgroundColor: '#fee2e2',
  },
  tagConflictText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#b91c1c',
  },
  tagRep: {
    backgroundColor: '#eef0ff',
  },
  tagRepText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#4338ca',
  },
  checkBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 2,
    borderColor: '#c7ebe5',
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
