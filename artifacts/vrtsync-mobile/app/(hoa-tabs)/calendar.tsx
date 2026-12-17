import React, { useEffect, useRef } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import StatusBarFill from '@/components/StatusBarFill';
import NavyHeader, { subtitleStyles as ss } from '@/components/NavyHeader';
import { useNavyHeaderProps } from '@/components/useNavyHeaderProps';
import ScheduleView from '@/components/schedule/ScheduleView';
import { useCommunity } from '@/client/contexts/CommunityContext';
import { useAuth } from '@/client/contexts/AuthContext';

export default function HoaScheduleScreen() {
  const router = useRouter();
  const { taskId } = useLocalSearchParams<{ taskId?: string }>();
  const deepLinkTaskRef = useRef<string | null>(null);
  const { activeCommunity } = useCommunity();
  const { user } = useAuth();
  const navyHeaderProps = useNavyHeaderProps();

  useEffect(() => {
    if (taskId && deepLinkTaskRef.current !== taskId) {
      deepLinkTaskRef.current = taskId;
      router.push({ pathname: '/task/[id]', params: { id: taskId } });
    }
  }, [taskId, router]);

  const communityId = activeCommunity?.id ?? user?.hoaCommunityId ?? undefined;

  return (
    <View style={styles.container}>
      <StatusBarFill />
      <NavyHeader {...navyHeaderProps}>
        <View style={ss.subtitleRow}>
          <Text style={ss.subtitleText}>SCHEDULE</Text>
        </View>
      </NavyHeader>

      {communityId ? (
        <ScheduleView communityId={communityId} canMark={false} />
      ) : (
        <View style={styles.emptyState}>
          <Ionicons name="calendar-outline" size={48} color="#ccc" />
          <Text style={styles.emptyTitle}>No Community Selected</Text>
          <Text style={styles.emptySubtitle}>
            Your contract schedule will appear here once your community is connected.
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f5f7fa',
  },
  emptyState: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 32,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#0C1D31',
  },
  emptySubtitle: {
    fontSize: 14,
    color: '#7a869a',
    textAlign: 'center',
    lineHeight: 20,
  },
});
