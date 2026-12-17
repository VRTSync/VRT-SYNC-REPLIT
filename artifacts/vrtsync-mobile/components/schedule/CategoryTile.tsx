import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { formatDateTileParts } from '@/lib/schedule/model';

const CATEGORY_STYLES: Record<string, { bg: string; color: string }> = {
  landscape: { bg: '#eef7e4', color: '#4d8a1c' },
  irrigation: { bg: '#e6f1fd', color: '#1767c2' },
  tree: { bg: '#e5f3e8', color: '#2e7d32' },
  snow: { bg: '#eef1f5', color: '#52627a' },
};

export function CategoryTile({
  category,
  variant = 'category',
  startDate,
}: {
  category: string;
  variant?: 'category' | 'done' | 'date';
  startDate?: string;
}) {
  if (variant === 'done') {
    return (
      <View style={[styles.tile, { backgroundColor: '#dcfce9' }]}>
        <Ionicons name="checkmark" size={22} color="#047857" />
      </View>
    );
  }

  if (variant === 'date' && startDate) {
    const { month, day } = formatDateTileParts(startDate);
    return (
      <View style={styles.dateTile}>
        <Text style={styles.dateMonth}>{month}</Text>
        <Text style={styles.dateDay}>{day}</Text>
      </View>
    );
  }

  const palette = CATEGORY_STYLES[category] ?? CATEGORY_STYLES.landscape;

  return (
    <View style={[styles.tile, { backgroundColor: palette.bg }]}>
      {category === 'tree' ? (
        <MaterialCommunityIcons name="pine-tree" size={21} color={palette.color} />
      ) : category === 'irrigation' ? (
        <Ionicons name="water-outline" size={21} color={palette.color} />
      ) : category === 'snow' ? (
        <Ionicons name="snow-outline" size={21} color={palette.color} />
      ) : (
        <Ionicons name="leaf-outline" size={21} color={palette.color} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  tile: {
    width: 42,
    height: 42,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dateTile: {
    width: 42,
    height: 42,
    borderRadius: 13,
    backgroundColor: '#f3f6f9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dateMonth: {
    fontSize: 9.5,
    fontWeight: '800',
    color: '#25C1AC',
    letterSpacing: 0.8,
    lineHeight: 11,
  },
  dateDay: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0C1D31',
    marginTop: 2,
    lineHeight: 18,
    fontVariant: ['tabular-nums'],
  },
});
