import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { EmptyState } from '../components/EmptyState';
import { IconButton } from '../components/IconButton';
import { LineChart } from '../components/LineChart';
import { ScreenHeader } from '../components/ScreenHeader';
import { useLiveQuery } from '../db/live';
import { hasOtherCardio, lastSport, listRuns, type Run } from '../db/repo/runs';
import { addDays, formatShortDate, fromDateKey, todayKey } from '../domain/dates';
import { formatClock, formatKm, labelOf, rateOf, SPORTS, type ActivitySport } from '../domain/run';
import type { RootScreenProps } from '../navigation/types';
import { colors, radius, spacing } from '../theme';

/** Monday of the week a day falls in. */
function weekStart(date: string): string {
  const d = fromDateKey(date);
  return addDays(date, -((d.getDay() + 6) % 7));
}

function total(runs: Run[]) {
  const metres = runs.reduce((s, r) => s + r.distanceM, 0);
  const seconds = runs.reduce((s, r) => s + r.activeS, 0);
  return { km: formatKm(metres), count: runs.length, time: formatClock(seconds * 1000) };
}

/**
 * Every run, or every ride: this week and this month at a glance, distance over time, and the
 * list. Other cardio imported from intervals.icu gets a third tab, counted in time rather than
 * kilometres, since the elliptical goes nowhere.
 */
export function RunHistoryScreen({ navigation, route }: RootScreenProps<'RunHistory'>) {
  const [sport, setSport] = useState<ActivitySport>(() => route.params?.sport ?? lastSport());
  const s = SPORTS[sport];
  const { runs, other } = useLiveQuery(() => ({ runs: listRuns(sport), other: hasOtherCardio() }), [sport]);
  const tabs: ActivitySport[] = other || sport === 'cardio' ? ['run', 'ride', 'cardio'] : ['run', 'ride'];
  const byTime = sport === 'cardio';
  const today = todayKey();
  const week = total(runs.filter((r) => r.date >= weekStart(today)));
  const month = total(runs.filter((r) => r.date.slice(0, 7) === today.slice(0, 7)));
  const all = total(runs);
  const rate = (r: Run) => {
    const x = rateOf(sport, r.distanceM, r.activeS * 1000);
    return `${x.value} ${x.unit}`;
  };
  const chart = [...runs].reverse().map((r) => ({
    x: Date.parse(r.date),
    y: byTime ? r.activeS / 60 : r.distanceM / 1000,
    label: byTime ? `${formatShortDate(r.date)} · ${labelOf(r.sport, r.activityType)}` : `${formatShortDate(r.date)} · ${rate(r)}`,
  }));

  return (
    <View style={styles.screen}>
      <ScreenHeader modal left={<IconButton name="close" size={28} onPress={() => navigation.goBack()} accessibilityLabel="close" />} title={`Your ${s.plural}`} />
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.segments} accessibilityRole="tablist">
          {tabs.map((k) => (
            <Pressable
              key={k}
              onPress={() => setSport(k)}
              accessibilityRole="tab"
              accessibilityState={{ selected: k === sport }}
              style={[styles.segment, k === sport && styles.segmentOn]}
            >
              <Ionicons name={SPORTS[k].icon} size={18} color={k === sport ? colors.text : colors.textMuted} />
              <Text style={[styles.segmentText, k === sport && styles.segmentTextOn]}>{k === 'cardio' ? 'Other' : `${SPORTS[k].label}s`}</Text>
            </Pressable>
          ))}
        </View>
        {runs.length === 0 ? (
          <EmptyState
            icon={sport === 'ride' ? 'bicycle-outline' : sport === 'cardio' ? 'pulse-outline' : 'walk-outline'}
            title={`No ${s.plural} yet`}
            hint={
              sport === 'cardio'
                ? 'Walks, the elliptical, rowing and the rest arrive from intervals.icu.'
                : 'Start one from the Cardio tab, or connect intervals.icu there, and it will show up here.'
            }
          />
        ) : (
          <>
            <View style={styles.totals}>
              {[
                { label: 'This week', t: week },
                { label: 'This month', t: month },
                { label: 'All time', t: all },
              ].map(({ label, t }) => (
                <View key={label} style={styles.total}>
                  {byTime ? (
                    <Text style={styles.totalKm}>{t.time}</Text>
                  ) : (
                    <Text style={styles.totalKm}>
                      {t.km}
                      <Text style={styles.totalUnit}> km</Text>
                    </Text>
                  )}
                  <Text style={styles.totalSub}>
                    {t.count} {t.count === 1 ? s.noun : s.plural}
                  </Text>
                  <Text style={styles.totalLabel}>{label}</Text>
                </View>
              ))}
            </View>
            {byTime ? (
              <LineChart days points={chart} format={(y) => `${Math.round(y)} min`} axisFormat={(y) => String(Math.round(y))} />
            ) : (
              <LineChart days points={chart} format={(y) => `${y.toFixed(2)} km`} axisFormat={(y) => y.toFixed(1)} />
            )}
            <View style={styles.list}>
              {runs.map((r) => (
                <Pressable
                  key={r.id}
                  onPress={() => navigation.navigate('RunSummary', { runId: r.id })}
                  style={({ pressed }) => [styles.row, pressed && styles.pressed]}
                >
                  <Ionicons name={s.icon} size={22} color={colors.accent} />
                  <View style={styles.rowText}>
                    <Text style={styles.rowTitle} numberOfLines={1}>
                      {byTime ? `${labelOf(r.sport, r.activityType)} · ${formatClock(r.activeS * 1000)}` : `${formatKm(r.distanceM)} km`}
                    </Text>
                    <Text style={styles.rowSub} numberOfLines={1}>
                      {[
                        formatShortDate(r.date),
                        byTime ? (r.distanceM >= 10 ? `${formatKm(r.distanceM)} km` : null) : formatClock(r.activeS * 1000),
                        byTime ? null : rate(r),
                        r.avgHr ? `♥ ${r.avgHr}` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                  </View>
                  {r.source === 'intervals' ? <Ionicons name="cloud-download-outline" size={14} color={colors.textMuted} /> : null}
                  <Ionicons name="chevron-forward" size={18} color={colors.border} />
                </Pressable>
              ))}
            </View>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.md, gap: spacing.md, paddingBottom: spacing.xl * 2 },
  segments: { flexDirection: 'row', backgroundColor: colors.card, borderRadius: radius.sm, padding: 3 },
  segment: { flex: 1, flexDirection: 'row', gap: 6, paddingVertical: 9, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm - 2 },
  segmentOn: { backgroundColor: colors.cardHeader },
  segmentText: { color: colors.textMuted, fontSize: 15, fontWeight: '600' },
  segmentTextOn: { color: colors.text },
  totals: { flexDirection: 'row', backgroundColor: colors.card, borderRadius: radius.md, paddingVertical: spacing.md },
  total: { flex: 1, alignItems: 'center', gap: 2 },
  totalKm: { color: colors.text, fontSize: 22, fontWeight: '800', fontVariant: ['tabular-nums'] },
  totalUnit: { color: colors.textMuted, fontSize: 13, fontWeight: '600' },
  totalSub: { color: colors.textMuted, fontSize: 13 },
  totalLabel: { color: colors.textMuted, fontSize: 11, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 },
  list: { backgroundColor: colors.card, borderRadius: radius.md, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  rowText: { flex: 1, gap: 2 },
  rowTitle: { color: colors.text, fontSize: 17, fontWeight: '700' },
  rowSub: { color: colors.textMuted, fontSize: 13 },
  pressed: { backgroundColor: colors.cardHeader },
});
