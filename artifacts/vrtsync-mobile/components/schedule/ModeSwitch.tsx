import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, type LayoutChangeEvent } from 'react-native';
import Animated, { useSharedValue, useAnimatedStyle, withTiming, Easing } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';

export type TasksMode = 'tasks' | 'schedule';

interface ModeSwitchProps {
  mode: TasksMode;
  onChange: (mode: TasksMode) => void;
  tasksCount: number;
  /** Pass null when the active community has no contract to hide the Schedule count pill. */
  scheduleCount: number | null;
  scheduleHasLate: boolean;
}

export default function ModeSwitch({
  mode,
  onChange,
  tasksCount,
  scheduleCount,
  scheduleHasLate,
}: ModeSwitchProps) {
  const [containerWidth, setContainerWidth] = useState(0);
  const translateX = useSharedValue(mode === 'schedule' ? 1 : 0);

  const halfWidth = containerWidth > 8 ? (containerWidth - 8) / 2 : 0;

  useEffect(() => {
    translateX.value = withTiming(mode === 'schedule' ? 1 : 0, {
      duration: 250,
      easing: Easing.bezier(0.3, 0.7, 0.2, 1),
    });
  }, [mode, translateX]);

  const thumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value * halfWidth }],
    width: halfWidth,
  }));

  const handleLayout = (e: LayoutChangeEvent) => {
    setContainerWidth(e.nativeEvent.layout.width);
  };

  const tasksActive = mode === 'tasks';
  const schedActive = mode === 'schedule';

  return (
    <View style={styles.wrapper} onLayout={handleLayout} accessibilityRole="tablist" testID="tasks-mode-switch">
      {halfWidth > 0 && <Animated.View style={[styles.thumb, thumbStyle]} pointerEvents="none" />}

      <TouchableOpacity
        style={styles.tab}
        onPress={() => onChange('tasks')}
        activeOpacity={0.8}
        accessibilityRole="tab"
        accessibilityState={{ selected: tasksActive }}
        accessibilityLabel={`Tasks, ${tasksCount}`}
        testID="mode-switch-tasks"
      >
        <Ionicons name="list-outline" size={17} color={tasksActive ? '#fff' : '#6b7280'} />
        <Text style={[styles.label, tasksActive && styles.labelActive]}>Tasks</Text>
        <View style={[styles.pill, tasksActive ? styles.pillActive : styles.pillInactive]}>
          <Text style={[styles.pillText, tasksActive ? styles.pillTextActive : styles.pillTextInactive]}>
            {tasksCount}
          </Text>
        </View>
      </TouchableOpacity>

      <TouchableOpacity
        style={styles.tab}
        onPress={() => onChange('schedule')}
        activeOpacity={0.8}
        accessibilityRole="tab"
        accessibilityState={{ selected: schedActive }}
        accessibilityLabel={scheduleCount === null ? 'Schedule' : `Schedule, ${scheduleCount}`}
        testID="mode-switch-schedule"
      >
        <Ionicons name="calendar-outline" size={17} color={schedActive ? '#fff' : '#6b7280'} />
        <Text style={[styles.label, schedActive && styles.labelActive]}>Schedule</Text>
        {scheduleCount !== null && (
          <View
            style={[
              styles.pill,
              scheduleHasLate
                ? schedActive
                  ? styles.pillHotActive
                  : styles.pillHotInactive
                : schedActive
                ? styles.pillActive
                : styles.pillInactive,
            ]}
          >
            <Text
              style={[
                styles.pillText,
                scheduleHasLate
                  ? schedActive
                    ? styles.pillTextHotActive
                    : styles.pillTextHotInactive
                  : schedActive
                  ? styles.pillTextActive
                  : styles.pillTextInactive,
              ]}
            >
              {scheduleCount}
            </Text>
          </View>
        )}
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    flexDirection: 'row',
    backgroundColor: '#fff',
    borderRadius: 14,
    padding: 4,
    minHeight: 44,
    position: 'relative',
    shadowColor: '#0C1D31',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 8,
    elevation: 2,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(12,29,49,0.05)',
  },
  thumb: {
    position: 'absolute',
    top: 4,
    bottom: 4,
    left: 4,
    backgroundColor: '#0C1D31',
    borderRadius: 10,
    shadowColor: '#0C1D31',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 2,
  },
  tab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    minHeight: 44,
    paddingHorizontal: 6,
    borderRadius: 10,
    zIndex: 1,
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: '#6b7280',
  },
  labelActive: {
    color: '#fff',
  },
  pill: {
    minWidth: 20,
    height: 20,
    paddingHorizontal: 6,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillInactive: {
    backgroundColor: '#f0f2f5',
  },
  pillActive: {
    backgroundColor: '#25C1AC',
  },
  pillHotInactive: {
    backgroundColor: '#fee2e2',
  },
  pillHotActive: {
    backgroundColor: '#ef4444',
  },
  pillText: {
    fontSize: 11.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  pillTextInactive: {
    color: '#374151',
  },
  pillTextActive: {
    color: '#0C1D31',
  },
  pillTextHotInactive: {
    color: '#b91c1c',
  },
  pillTextHotActive: {
    color: '#fff',
  },
});
