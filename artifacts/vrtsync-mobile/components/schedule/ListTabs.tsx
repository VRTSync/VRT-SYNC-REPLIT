import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';

export type ScheduleListTab = 'need' | 'up' | 'done';

interface ListTabsProps {
  activeTab: ScheduleListTab;
  onChange: (tab: ScheduleListTab) => void;
  needCount: number;
  hasLate: boolean;
  upCount: number;
  doneCount: number;
  isHoa: boolean;
}

type PillTone = 'red' | 'amber' | 'green' | 'gray';

function getPillColors(tone: PillTone, active: boolean, count: number): { bg: string; text: string } {
  if (count === 0) {
    return active ? { bg: '#0C1D31', text: '#fff' } : { bg: '#f0f2f5', text: '#6b7280' };
  }
  if (tone === 'red') {
    return active ? { bg: '#ef4444', text: '#fff' } : { bg: '#fee2e2', text: '#b91c1c' };
  }
  if (tone === 'amber') {
    return active ? { bg: '#f59e0b', text: '#fff' } : { bg: '#fef3c7', text: '#92400e' };
  }
  if (tone === 'green') {
    return active ? { bg: '#10b981', text: '#fff' } : { bg: '#d1fae5', text: '#047857' };
  }
  return active ? { bg: '#0C1D31', text: '#fff' } : { bg: '#f0f2f5', text: '#6b7280' };
}

export default function ListTabs({
  activeTab,
  onChange,
  needCount,
  hasLate,
  upCount,
  doneCount,
  isHoa,
}: ListTabsProps) {
  const tabs: { key: ScheduleListTab; label: string; count: number; tone: PillTone }[] = [
    {
      key: 'need',
      label: isHoa ? 'Now' : 'Needs doing',
      count: needCount,
      tone: hasLate ? (isHoa ? 'amber' : 'red') : 'gray',
    },
    {
      key: 'up',
      label: 'Coming up',
      count: upCount,
      tone: 'gray',
    },
    {
      key: 'done',
      label: 'Done',
      count: doneCount,
      tone: 'green',
    },
  ];

  return (
    <View style={styles.row} accessibilityRole="tablist">
      {tabs.map(t => {
        const active = activeTab === t.key;
        const colors = getPillColors(t.tone, active, t.count);
        return (
          <TouchableOpacity
            key={t.key}
            style={styles.tab}
            onPress={() => onChange(t.key)}
            activeOpacity={0.75}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            testID={`schedule-tab-${t.key}`}
          >
            <Text style={[styles.label, active && styles.labelActive]} numberOfLines={1}>
              {t.label}
            </Text>
            <View style={[styles.pill, { backgroundColor: colors.bg }]}>
              <Text style={[styles.pillText, { color: colors.text }]}>{t.count}</Text>
            </View>
            {active && <View style={styles.underline} />}
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: '#e8ecf2',
    marginBottom: 14,
    gap: 4,
  },
  tab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 6,
    paddingVertical: 10,
    position: 'relative',
  },
  label: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#6b7280',
  },
  labelActive: {
    color: '#0C1D31',
    fontWeight: '700',
  },
  pill: {
    minWidth: 19,
    height: 19,
    paddingHorizontal: 5,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillText: {
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  underline: {
    position: 'absolute',
    left: 8,
    right: 8,
    bottom: -1,
    height: 3,
    borderTopLeftRadius: 3,
    borderTopRightRadius: 3,
    backgroundColor: '#25C1AC',
  },
});
