import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useLiveQuery } from '../db/live';
import { listRuns, runsOn, yogaOn, type Run } from '../db/repo/runs';
import { addDays, fromDateKey, todayKey } from '../domain/dates';
import { agoLabel } from '../domain/intervals';
import { formatClock, formatKm, labelOf, rateOf, RECORDABLE, SPORTS, type Sport } from '../domain/run';
import { readConnection, useIntervalsProgress, useIntervalsSyncing } from '../intervals/sync';
import { activeMsAt, useRun } from '../run/tracker';
import { setSelectedDate } from '../state/selectedDate';
import { tipDone } from '../state/tips';
import { colors, radius, spacing } from '../theme';
import { HeroCard } from './HeroCard';
import { RunArt } from './RunArt';
import { TipTarget } from './TipTarget';


/**
 * The top of the Cardio tab. The day's routine is the page, so starting a run or a ride is two
 * small buttons above it rather than a card competing with it; the big map card only appears
 * while something is being recorded, when it is the thing that matters. The buttons are there
 * on every day, so they never seem to vanish: a recording is always of now, so starting one
 * from another day brings the view back to today, where it will be saved.
 */
export function RunQuickStart({ date }: { date: string }) {
  const navigation = useNavigation();
  const run = useRun();
  const [now, setNow] = useState(Date.now());
  const week = useLiveQuery(() => {
    const monday = addDays(todayKey(), -((fromDateKey(todayKey()).getDay() + 6) % 7));
    const all = listRuns();
    const km = (sport: Sport) => all.filter((r) => r.sport === sport && r.date >= monday).reduce((s, r) => s + r.distanceM, 0);
    const cardio = all.filter((r) => r.sport === 'cardio' && r.date >= monday).length;
    return { run: km('run'), ride: km('ride'), cardio, any: all.length > 0, intervals: readConnection() };
  });
  const syncing = useIntervalsSyncing();
  const progress = useIntervalsProgress();

  // The live card's clock; when idle, a slow tick keeps "Synced 5 min ago" honest.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), run.status === 'idle' ? 30_000 : 1000);
    return () => clearInterval(timer);
  }, [run.status]);

  const open = (sport: Sport) => {
    tipDone('runStart');
    if (date !== todayKey()) setSelectedDate(todayKey());
    navigation.navigate('Run', { sport });
  };

  if (run.status !== 'idle') {
    const rate = rateOf(run.sport, run.distanceM, activeMsAt(run, now));
    return (
      <HeroCard
        art={<RunArt sport={run.sport} />}
        tag={{ label: run.status === 'paused' ? 'PAUSED' : 'RECORDING', live: run.status === 'running' }}
        title={`${formatKm(run.distanceM)} km`}
        subtitle={`${SPORTS[run.sport].label} · ${formatClock(activeMsAt(run, now))} · ${rate.value} ${rate.unit}`}
        action={{ label: `Open ${SPORTS[run.sport].noun}`, icon: 'map', onPress: () => open(run.sport) }}
      />
    );
  }
  const summary = [
    week.run > 0 ? `${formatKm(week.run)} km run` : null,
    week.ride > 0 ? `${formatKm(week.ride)} km ridden` : null,
    week.cardio > 0 ? `${week.cardio} cardio` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  // intervals.icu: how fresh the import is, or an offer to connect it.
  const icu = week.intervals;
  const icuLabel = syncing ? (progress && progress.total > 0 ? `Importing ${progress.done}/${progress.total}` : 'Syncing…') : icu ? (icu.syncedAt ? `Synced ${agoLabel(icu.syncedAt, now)}` : 'intervals.icu') : 'intervals.icu';

  return (
    <TipTarget id="runStart" style={styles.wrap}>
      <View style={styles.tiles}>
        {RECORDABLE.map((sport) => (
          <Pressable
            key={sport}
            onPress={() => open(sport)}
            accessibilityRole="button"
            accessibilityLabel={`start a ${SPORTS[sport].noun}`}
            style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
          >
            <View style={styles.tileIcon}>
              <Ionicons name={SPORTS[sport].icon} size={22} color={colors.accent} />
            </View>
            <View style={styles.tileText}>
              <Text style={styles.tileTitle}>{SPORTS[sport].label}</Text>
              <Text style={styles.tileSub}>GPS</Text>
            </View>
            <Ionicons name="play" size={16} color={colors.accent} />
          </Pressable>
        ))}
      </View>
      <View style={styles.links}>
        {week.any ? (
          <Pressable onPress={() => navigation.navigate('RunHistory')} hitSlop={6} accessibilityRole="button" style={({ pressed }) => [styles.link, pressed && styles.pressed]}>
            <Text style={styles.linkText} numberOfLines={1}>
              {summary ? `This week: ${summary}` : 'Your runs and rides'}
            </Text>
            <Ionicons name="chevron-forward" size={14} color={colors.accent} />
          </Pressable>
        ) : (
          <View />
        )}
        <Pressable
          onPress={() => navigation.navigate('Intervals')}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={icu ? `intervals.icu, ${icuLabel}` : 'connect intervals.icu'}
          style={({ pressed }) => [styles.icu, pressed && styles.pressed]}
        >
          <Ionicons
            name={icu?.last?.error && !syncing ? 'alert-circle-outline' : icu ? 'sync' : 'cloud-download-outline'}
            size={14}
            color={icu?.last?.error && !syncing ? colors.red : colors.textMuted}
          />
          <Text style={styles.icuText} numberOfLines={1}>
            {icuLabel}
          </Text>
        </Pressable>
      </View>
    </TipTarget>
  );
}

/** The runs and rides recorded on a day, listed with the rest of what was done. */
export function RunsOnDay({ date }: { date: string }) {
  return <ActivityRows rows={useLiveQuery(() => runsOn(date), [date])} />;
}

/** The yoga a watch recorded on a day, listed with that day's stretching. */
export function YogaOnDay({ date }: { date: string }) {
  return <ActivityRows rows={useLiveQuery(() => yogaOn(date), [date])} />;
}

function ActivityRows({ rows }: { rows: Run[] }) {
  const navigation = useNavigation();
  if (rows.length === 0) return null;
  return (
    <View style={styles.list}>
      {rows.map((r) => {
        const rate = rateOf(r.sport, r.distanceM, r.activeS * 1000);
        // Other cardio may have no distance at all (the elliptical), and yoga never does: then time is the headline.
        const far = r.distanceM >= 10;
        const sub = [
          far ? formatClock(r.activeS * 1000) : null,
          far ? `${rate.value} ${rate.unit}` : null,
          r.ascentM > 0 && r.sport !== 'cardio' ? `${Math.round(r.ascentM)} m climb` : null,
          r.avgHr ? `♥ ${r.avgHr}` : null,
          !far && r.calories ? `${r.calories} kcal` : null,
        ].filter(Boolean);
        return (
          <Pressable
            key={r.id}
            onPress={() => navigation.navigate('RunSummary', { runId: r.id })}
            style={({ pressed }) => [styles.row, pressed && styles.pressed]}
            accessibilityRole="button"
          >
            <View style={styles.rowIcon}>
              <Ionicons name={SPORTS[r.sport].icon} size={22} color={colors.accent} />
            </View>
            <View style={styles.rowText}>
              <Text style={styles.rowTitle} numberOfLines={1}>
                {labelOf(r.sport, r.activityType)} · {far ? `${formatKm(r.distanceM)} km` : formatClock(r.activeS * 1000)}
              </Text>
              {sub.length > 0 ? (
                <Text style={styles.rowSub} numberOfLines={1}>
                  {sub.join(' · ')}
                </Text>
              ) : null}
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.border} />
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginHorizontal: spacing.md, gap: spacing.sm },
  tiles: { flexDirection: 'row', gap: spacing.sm },
  tile: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm + 2,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.card,
  },
  tileIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.cardHeader, alignItems: 'center', justifyContent: 'center' },
  tileText: { flex: 1 },
  tileTitle: { color: colors.text, fontSize: 17, fontWeight: '700' },
  tileSub: { color: colors.textMuted, fontSize: 12, fontWeight: '600', letterSpacing: 0.4 },
  links: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  link: { flexDirection: 'row', alignItems: 'center', gap: 2, flexShrink: 1, paddingHorizontal: spacing.xs },
  linkText: { color: colors.accent, fontSize: 14, fontWeight: '600', flexShrink: 1 },
  icu: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 0, paddingHorizontal: spacing.xs },
  icuText: { color: colors.textMuted, fontSize: 13, fontWeight: '600' },
  list: { gap: spacing.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    marginHorizontal: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.card,
  },
  rowIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.cardHeader, alignItems: 'center', justifyContent: 'center' },
  rowText: { flex: 1, gap: 2 },
  rowTitle: { color: colors.text, fontSize: 17, fontWeight: '700' },
  rowSub: { color: colors.textMuted, fontSize: 14 },
  pressed: { opacity: 0.75 },
});
