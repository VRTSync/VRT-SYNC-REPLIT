import React, { useEffect, useRef } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Animated, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { QueueToastState } from '@/client/contexts/ScheduleQueueContext';

interface ScheduleToastProps {
  toast: QueueToastState | null;
  onUndo?: () => void;
  onDismiss: () => void;
}

export default function ScheduleToast({ toast, onUndo, onDismiss }: ScheduleToastProps) {
  const insets = useSafeAreaInsets();
  const translateY = useRef(new Animated.Value(14)).current;
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (toast) {
      translateY.setValue(14);
      opacity.setValue(0);
      Animated.parallel([
        Animated.timing(translateY, { toValue: 0, duration: 260, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 1, duration: 240, useNativeDriver: true }),
      ]).start();
    }
  }, [toast?.key, translateY, opacity]);

  if (!toast) return null;

  const isOffline = toast.tone === 'offline';
  const isError = toast.tone === 'error';
  const hasUndo = Boolean(onUndo && (toast.undoEntryId || toast.undoCompletionId));
  const bottomOffset = Platform.OS === 'web' ? 96 : insets.bottom + 84;

  return (
    <Animated.View
      style={[
        styles.container,
        {
          bottom: bottomOffset,
          opacity,
          transform: [{ translateY }],
        },
      ]}
      pointerEvents="box-none"
      testID="schedule-toast"
    >
      <View style={styles.toast}>
        <View
          style={[
            styles.iconCircle,
            isOffline ? styles.iconAmber : isError ? styles.iconRed : styles.iconTeal,
          ]}
        >
          <Ionicons
            name={isOffline ? 'time-outline' : isError ? 'alert-outline' : 'checkmark'}
            size={16}
            color="#fff"
          />
        </View>
        <Text style={styles.message} numberOfLines={2}>
          {toast.message}
        </Text>
        {hasUndo ? (
          <TouchableOpacity
            style={styles.undoBtn}
            onPress={onUndo}
            activeOpacity={0.7}
            accessibilityRole="button"
            testID="schedule-toast-undo"
          >
            <Text style={styles.undoText}>Undo</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={styles.dismissBtn}
            onPress={onDismiss}
            accessibilityLabel="Dismiss notification"
          >
            <Ionicons name="close" size={16} color="rgba(255,255,255,0.6)" />
          </TouchableOpacity>
        )}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    left: 14,
    right: 14,
    zIndex: 40,
  },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(12,29,49,0.96)',
    borderRadius: 16,
    paddingVertical: 12,
    paddingLeft: 12,
    paddingRight: 14,
    shadowColor: '#081424',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.35,
    shadowRadius: 18,
    elevation: 10,
  },
  iconCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconTeal: {
    backgroundColor: '#25C1AC',
  },
  iconAmber: {
    backgroundColor: '#f59e0b',
  },
  iconRed: {
    backgroundColor: '#ef4444',
  },
  message: {
    flex: 1,
    color: '#fff',
    fontSize: 13.5,
    fontWeight: '500',
    lineHeight: 18,
  },
  undoBtn: {
    paddingHorizontal: 8,
    paddingVertical: 6,
    minHeight: 36,
    justifyContent: 'center',
  },
  undoText: {
    color: '#7ee8d9',
    fontSize: 14,
    fontWeight: '700',
  },
  dismissBtn: {
    padding: 4,
  },
});
