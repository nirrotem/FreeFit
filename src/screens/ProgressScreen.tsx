import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { CategoryDot } from '../components/CategoryDot';
import { EmptyState } from '../components/EmptyState';
import { IconButton } from '../components/IconButton';
import { LineChart, type ChartPoint } from '../components/LineChart';
import { ScreenHeader } from '../components/ScreenHeader';
import { useLiveQuery } from '../db/live';
import { getExercise } from '../db/repo/exercises';
import { allStrengthSessions, exercisesWithHistory, listExerciseTests, sessionsForExercise } from '../db/repo/workouts';
import { formatDuration, formatShortDate, relativeLabel } from '../domain/dates';
import { bestTests, describeResult, testName } from '../domain/exerciseTest';
import { seriesFor, trend, type SessionPoint } from '../domain/progressStats';
import type { RootScreenProps } from '../navigation/types';
import { colors, radius, spacing } from '../theme';

/** What the line shows. Each metric picks one number out of a session. */
const METRICS = [
  { key: 'oneRepMax', label: 'Est. 1RM', unit: 'kg' },
  { key: 'weight', label: 'Top set', unit: 'kg' },
  { key: 'volume', label: 'Volume', unit: 'kg' },
] as const;
/** Bodyweight work has nothing on a weight axis, so it trends in reps (volume is reps there too). */
const BODYWEIGHT_METRICS = [
  { key: 'reps', label: 'Best set', unit: 'reps' },
  { key: 'volume', label: 'Total reps', unit: 'reps' },
] as const;
/** A timed exercise's sets are seconds: the longest one, and how long it was done for in all. */
const TIMED_METRICS = [
  { key: 'reps', label: 'Longest', unit: 'time' },
  { key: 'volume', label: 'Total time', unit: 'time' },
] as const;
type MetricKey = (typeof METRICS)[number]['key'] | (typeof BODYWEIGHT_METRICS)[number]['key'];

const shortDate = (date: string) => `${Number(date.slice(8, 10))}/${Number(date.slice(5, 7))}`;
const round = (n: number) => Math.round(n * 10) / 10;

/**
 * Progress over time: one exercise, or every strength session together. Both live here so the
 * chart, metrics and "what changed" summary stay the same whichever way you came in.
 */
export function ProgressScreen({ navigation, route }: RootScreenProps<'Progress'>) {
  const { exerciseId } = route.params ?? {};
  const [metric, setMetric] = useState<MetricKey>('oneRepMax');

  const { series, title, subtitle, others, timed, tests } = useLiveQuery(() => {
    if (exerciseId !== undefined) {
      const all = exercisesWithHistory();
      const me = all.find((e) => e.exerciseId === exerciseId);
      return {
        series: seriesFor(sessionsForExercise(exerciseId)),
        title: me?.name ?? 'Progress',
        subtitle: me ? `${me.sessions} session${me.sessions === 1 ? '' : 's'}` : '',
        others: all.filter((e) => e.exerciseId !== exerciseId),
        timed: getExercise(exerciseId)?.measure === 'time',
        tests: listExerciseTests({ exerciseId }),
      };
    }
    const sessions = allStrengthSessions();
    return {
      series: seriesFor(sessions),
      title: 'Strength progress',
      subtitle: 'Every logged workout',
      others: exercisesWithHistory(),
      timed: false,
      tests: listExerciseTests(),
    };
  }, [exerciseId]);
  const best = bestTests(tests, (t) => t.workoutExerciseId);

  const bodyweight = series.length > 0 && series.every((p: SessionPoint) => p.weight === 0);
  const offered: readonly { key: MetricKey; label: string; unit: string }[] = timed ? TIMED_METRICS : bodyweight ? BODYWEIGHT_METRICS : METRICS;
  // Volume is the only metric that means anything for a whole workout; 1RM of a mixed session doesn't.
  const metrics = exerciseId === undefined ? offered.filter((m) => m.key === 'volume') : offered;
  const active = metrics.find((m) => m.key === metric) ?? metrics[0];
  const values = series.map((p: SessionPoint) => p[active.key]);
  const movement = trend(values);
  const asTime = active.unit === 'time';
  /** One value in the metric's own terms: "1:30" for a time, "62.5 kg" or "12 reps" otherwise. */
  const show = (y: number) => (asTime ? formatDuration(Math.round(Math.abs(y))) : `${round(y)} ${active.unit}`);
  const points: ChartPoint[] = series.map((p: SessionPoint, i: number) => ({
    x: Date.parse(p.date) || i,
    y: p[active.key],
    label: `${shortDate(p.date)} · ${timed ? formatDuration(p.reps) : p.weight > 0 ? `${round(p.weight)} kg × ${p.reps}` : `${p.reps} reps`}`,
  }));

  return (
    <View style={styles.screen}>
      <ScreenHeader
        modal
        left={<IconButton name="close" size={28} onPress={() => navigation.goBack()} accessibilityLabel="close" />}
        title="Progress"
        right={
          exerciseId !== undefined ? (
            <IconButton name="stats-chart" onPress={() => navigation.replace('Progress', {})} accessibilityLabel="all workouts" />
          ) : undefined
        }
      />
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.headline}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.subtitle}>{subtitle}</Text>
        </View>

        {series.length === 0 ? (
          <EmptyState icon="stats-chart-outline" title="Nothing to chart yet" hint="Tick some sets and they'll show up here." />
        ) : (
          <>
            {metrics.length > 1 ? (
              <View style={styles.tabs}>
                {metrics.map((m) => {
                  const on = m.key === active.key;
                  return (
                    <Pressable key={m.key} onPress={() => setMetric(m.key)} style={({ pressed }) => [styles.tab, on && styles.tabActive, pressed && styles.pressed]}>
                      <Text style={[styles.tabText, on && styles.tabTextActive]}>{m.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}

            <View style={styles.chartWrap}>
              <LineChart
                days
                points={points}
                format={show}
                // The axis column is narrow: drop the unit, and the decimal once the numbers are big.
                axisFormat={(y) => (asTime ? formatDuration(Math.round(y)) : Math.abs(y) >= 100 ? String(Math.round(y)) : String(round(y)))}
              />
            </View>

            <View style={styles.summary}>
              <Ionicons
                name={movement.change > 0 ? 'trending-up' : movement.change < 0 ? 'trending-down' : 'remove'}
                size={18}
                color={movement.change > 0 ? colors.green : movement.change < 0 ? colors.orange : colors.textMuted}
              />
              <Text style={styles.summaryText}>
                {series.length < 2
                  ? 'One session so far: the line starts once there are two.'
                  : `${movement.change >= 0 ? '+' : '−'}${show(movement.change).replace(/^-/, '')} since ${relativeLabel(series[0].date)} (${movement.percent >= 0 ? '+' : ''}${movement.percent}%)`}
              </Text>
            </View>
          </>
        )}

        {tests.length > 0 ? (
          <View style={styles.others}>
            {/* One-off 1RM / max-reps tests done in a workout, newest first. */}
            <Text style={styles.othersLabel}>Tests</Text>
            {tests.map((t) => (
              <Pressable
                key={t.workoutExerciseId}
                disabled={exerciseId !== undefined}
                onPress={() => navigation.replace('Progress', { exerciseId: t.exerciseId })}
                style={({ pressed }) => [styles.otherRow, pressed && styles.pressed]}
              >
                <Ionicons name="trophy-outline" size={16} color={best.has(t.workoutExerciseId) ? colors.orange : colors.textMuted} />
                <View style={styles.testText}>
                  <Text style={styles.testValue} numberOfLines={1}>
                    {describeResult(t.kind, t.result, t.measure)}
                    {best.has(t.workoutExerciseId) ? <Text style={styles.testBest}>  best</Text> : null}
                  </Text>
                  <Text style={styles.otherSub} numberOfLines={1}>
                    {exerciseId === undefined ? `${t.exerciseName} · ` : ''}
                    {testName(t.kind, t.measure)}
                  </Text>
                </View>
                <Text style={styles.otherSub}>{formatShortDate(t.date)}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        {others.length > 0 ? (
          <View style={styles.others}>
            <Text style={styles.othersLabel}>{exerciseId === undefined ? 'By exercise' : 'Other exercises'}</Text>
            {others.map((e) => (
              <Pressable
                key={e.exerciseId}
                onPress={() => navigation.replace('Progress', { exerciseId: e.exerciseId })}
                style={({ pressed }) => [styles.otherRow, pressed && styles.pressed]}
              >
                <CategoryDot category={e.category} size={12} />
                <Text style={styles.otherName} numberOfLines={1}>
                  {e.name}
                </Text>
                <Text style={styles.otherSub}>
                  {e.sessions} · {relativeLabel(e.lastDate)}
                </Text>
                <Ionicons name="chevron-forward" size={18} color={colors.border} />
              </Pressable>
            ))}
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.md, gap: spacing.md, paddingBottom: spacing.xl * 2 },
  headline: { gap: 2 },
  title: { color: colors.text, fontSize: 22, fontWeight: '700' },
  subtitle: { color: colors.textMuted, fontSize: 14 },
  tabs: { flexDirection: 'row', backgroundColor: colors.card, borderRadius: radius.sm, padding: 2 },
  tab: { flex: 1, paddingVertical: 8, alignItems: 'center', borderRadius: radius.sm - 2 },
  tabActive: { backgroundColor: colors.border },
  tabText: { color: colors.textMuted, fontSize: 14, fontWeight: '600' },
  tabTextActive: { color: colors.text },
  pressed: { opacity: 0.6 },
  chartWrap: { overflow: 'hidden' },
  summary: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.xs },
  summaryText: { flex: 1, color: colors.textMuted, fontSize: 14 },
  others: { backgroundColor: colors.card, borderRadius: radius.md, overflow: 'hidden' },
  othersLabel: { color: colors.textMuted, fontSize: 13, fontWeight: '600', textTransform: 'uppercase', padding: spacing.md, paddingBottom: spacing.sm },
  otherRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  otherName: { flex: 1, color: colors.text, fontSize: 16 },
  otherSub: { color: colors.textMuted, fontSize: 13 },
  testText: { flex: 1, gap: 2 },
  testValue: { color: colors.text, fontSize: 16 },
  testBest: { color: colors.orange, fontSize: 13, fontWeight: '700' },
});
