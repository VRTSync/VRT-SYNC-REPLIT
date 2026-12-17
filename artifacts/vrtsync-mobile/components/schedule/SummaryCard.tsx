import React from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Circle, Defs, LinearGradient as SvgLinearGradient, Stop } from 'react-native-svg';
import type { ScheduleContract } from '@/lib/schedule/api';
import { formatLongRange } from '@/lib/schedule/model';

interface SummaryCardProps {
  contracts: ScheduleContract[];
  selectedContractId: string;
  onSelectContract: (id: string) => void;
  doneCount: number;
  countedTotal: number;
  openCount: number;
  lateCount: number;
  isHoa: boolean;
}

const RING_SIZE = 76;
const STROKE_WIDTH = 7;
const RADIUS = (RING_SIZE - STROKE_WIDTH) / 2; // 34.5 -> close to 32
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export default function SummaryCard({
  contracts,
  selectedContractId,
  onSelectContract,
  doneCount,
  countedTotal,
  openCount,
  lateCount,
  isHoa,
}: SummaryCardProps) {
  const contract = contracts.find(c => c.id === selectedContractId) ?? contracts[0];
  if (!contract) return null;

  const progress = countedTotal > 0 ? Math.min(1, Math.max(doneCount / countedTotal, 0.015)) : 0.015;
  const strokeDashoffset = CIRCUMFERENCE * (1 - progress);

  return (
    <View style={styles.container}>
      {contracts.length > 1 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipsRow}
        >
          {contracts.map(c => {
            const active = c.id === contract.id;
            return (
              <TouchableOpacity
                key={c.id}
                style={[styles.chip, active && styles.chipActive]}
                onPress={() => onSelectContract(c.id)}
                activeOpacity={0.75}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]} numberOfLines={1}>
                  {c.title}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      )}

      <LinearGradient
        colors={['#0f2440', '#0C1D31', '#12304a']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={styles.card}
      >
        <View style={styles.glowCircle} pointerEvents="none" />

        <View style={styles.ringWrap}>
          <Svg width={RING_SIZE} height={RING_SIZE} style={styles.ringSvg}>
            <Defs>
              <SvgLinearGradient id="scheduleRingGrad" x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0" stopColor="#34d399" />
                <Stop offset="1" stopColor="#25C1AC" />
              </SvgLinearGradient>
            </Defs>
            <Circle
              cx={RING_SIZE / 2}
              cy={RING_SIZE / 2}
              r={RADIUS}
              fill="none"
              stroke="rgba(255,255,255,0.12)"
              strokeWidth={STROKE_WIDTH}
            />
            <Circle
              cx={RING_SIZE / 2}
              cy={RING_SIZE / 2}
              r={RADIUS}
              fill="none"
              stroke="url(#scheduleRingGrad)"
              strokeWidth={STROKE_WIDTH}
              strokeLinecap="round"
              strokeDasharray={`${CIRCUMFERENCE} ${CIRCUMFERENCE}`}
              strokeDashoffset={strokeDashoffset}
            />
          </Svg>
          <View style={styles.ringCenter}>
            <Text style={styles.ringDone}>{doneCount}</Text>
            <Text style={styles.ringTotal}>of {countedTotal} done</Text>
          </View>
        </View>

        <View style={styles.info}>
          <Text style={styles.overline}>CONTRACT YEAR</Text>
          <Text style={styles.title} numberOfLines={2}>
            {contract.title}
          </Text>
          <Text style={styles.dates}>
            {formatLongRange(contract.startDate, contract.endDate)}
          </Text>

          <View style={styles.kpis}>
            <View style={styles.kpiItem}>
              <View style={[styles.dot, { backgroundColor: '#25C1AC' }]} />
              <Text style={styles.kpiCount}>{openCount}</Text>
              <Text style={styles.kpiLabel}>open</Text>
            </View>
            <View style={styles.kpiItem}>
              <View style={[styles.dot, { backgroundColor: isHoa ? '#f59e0b' : '#f87171' }]} />
              <Text style={styles.kpiCount}>{lateCount}</Text>
              <Text style={styles.kpiLabel}>{isHoa ? 'past window' : 'overdue'}</Text>
            </View>
          </View>
        </View>
      </LinearGradient>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginBottom: 16,
  },
  chipsRow: {
    flexDirection: 'row',
    gap: 8,
    paddingBottom: 10,
  },
  chip: {
    backgroundColor: '#fff',
    borderRadius: 18,
    paddingHorizontal: 14,
    minHeight: 36,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#e5e7eb',
  },
  chipActive: {
    backgroundColor: '#0C1D31',
    borderColor: '#0C1D31',
  },
  chipText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#41506a',
    maxWidth: 200,
  },
  chipTextActive: {
    color: '#fff',
  },
  card: {
    borderRadius: 20,
    paddingVertical: 16,
    paddingRight: 16,
    paddingLeft: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    overflow: 'hidden',
    shadowColor: '#0C1D31',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.25,
    shadowRadius: 14,
    elevation: 4,
  },
  glowCircle: {
    position: 'absolute',
    right: -40,
    top: -60,
    width: 170,
    height: 170,
    borderRadius: 85,
    backgroundColor: 'rgba(37,193,172,0.16)',
  },
  ringWrap: {
    width: RING_SIZE,
    height: RING_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringSvg: {
    transform: [{ rotate: '-90deg' }],
  },
  ringCenter: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringDone: {
    fontSize: 21,
    fontWeight: '800',
    color: '#fff',
    letterSpacing: -0.5,
    lineHeight: 23,
    fontVariant: ['tabular-nums'],
  },
  ringTotal: {
    fontSize: 10.5,
    fontWeight: '600',
    color: 'rgba(255,255,255,0.65)',
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  info: {
    flex: 1,
  },
  overline: {
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 1.2,
    color: '#7ee8d9',
  },
  title: {
    fontSize: 16.5,
    fontWeight: '700',
    color: '#fff',
    marginTop: 2,
    letterSpacing: -0.2,
  },
  dates: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.62)',
    marginTop: 2,
  },
  kpis: {
    flexDirection: 'row',
    gap: 14,
    marginTop: 10,
    flexWrap: 'wrap',
  },
  kpiItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  kpiCount: {
    fontSize: 14,
    fontWeight: '800',
    color: '#fff',
    fontVariant: ['tabular-nums'],
  },
  kpiLabel: {
    fontSize: 11.5,
    fontWeight: '600',
    color: 'rgba(255,255,255,0.9)',
  },
});
