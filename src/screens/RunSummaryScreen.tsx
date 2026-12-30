import { Ionicons } from '@expo/vector-icons';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, Polyline } from 'react-native-maps';
import { IconButton } from '../components/IconButton';
import { LineChart } from '../components/LineChart';
import { confirm, showMenu } from '../components/menu';
import { ScreenHeader } from '../components/ScreenHeader';
import { useLiveQuery } from '../db/live';
import { bodyWeightKg, deleteRun, getRun } from '../db/repo/runs';
import { formatDayTitle } from '../domain/dates';
import { caloriesFor, formatClock, formatKm, groupSplits, labelOf, rateFromPace, rateOf, routeRegion, SPORTS } from '../domain/run';
import type { RootScreenProps } from '../navigation/types';
import { colors, radius, spacing } from '../theme';
import { HAS_MAP_TILES, RouteSketch } from '../components/RouteSketch';
import { segmentsOf } from './RunScreen';

/** Zone colours, easy to hard; a seventh zone (intervals.icu's default has seven) gets purple. */
const ZONE_COLORS = ['#8E8E93', '#0A84FF', '#30D158', '#FFD60A', '#FF9F0A', '#FF453A', '#BF5AF2'];

/**
 * One finished run or ride: its route on a map, the headline numbers, and every split. One
 * imported from intervals.icu adds what the watch and strap measured: heart rate over time, time
 * in each zone, training load, and its own calorie count.
 */
export function RunSummaryScreen({ navigation, route }: RootScreenProps<'RunSummary'>) {
  const { runId } = route.params;
  const { run, weight } = useLiveQuery(() => ({ run: getRun(runId), weight: bodyWeightKg() }), [runId]);
  if (!run) return <View style={styles.screen} />;

  const region = routeRegion(run.route);
  const segments = segmentsOf(run.route);
  const start = run.route[0];
  const end = run.route[run.route.length - 1];
  const sport = SPORTS[run.sport];
  // A ride's kilometres are shown in fives, each as the speed it was ridden at.
  const splits = groupSplits(run.splits, sport.splitKm);
  const splitRate = (seconds: number) => rateFromPace(run.sport, seconds / sport.splitKm);
  const fastest = splits.length > 0 ? Math.min(...splits) : 0;
  const slowest = splits.length > 0 ? Math.max(...splits) : 0;
  const calories = run.calories ?? caloriesFor(run.sport, run.distanceM, run.activeS * 1000, weight);
  const imported = run.source === 'intervals';
  const far = run.distanceM >= 10;
  const title = run.name ?? labelOf(run.sport, run.activityType);
  // Zones at the top that were never reached are left off (a seven-zone setup and an easy run).
  const zones = run.hrZones.slice(0, run.hrZones.reduce((last, s, i) => (s > 0 ? i + 1 : last), 0));
  const zoneTotal = zones.reduce((a, b) => a + b, 0);
  const average = rateOf(run.sport, run.distanceM, run.activeS * 1000);
  const started = new Date(run.startedAt);
  const time = `${String(started.getHours()).padStart(2, '0')}:${String(started.getMinutes()).padStart(2, '0')}`;

  const menu = () =>
    showMenu(title, [
      {
        label: `Delete ${sport.noun}`,
        destructive: true,
        onPress: () =>
          confirm(
            `Delete this ${sport.noun}?`,
            imported ? "It stays on intervals.icu, and won't be imported again." : 'Its route and splits go with it.',
            'Delete',
            () => {
              deleteRun(run.id);
              navigation.goBack();
            },
          ),
      },
    ]);

  // A recorded run shows the six it always has; an import leaves out what it doesn't have (the
  // elliptical has no distance) and adds the heart rate.
  const cardio = run.sport === 'cardio' || run.sport === 'yoga';
  const stats = [
    !cardio || far ? { label: 'Distance', value: `${formatKm(run.distanceM)} km` } : null,
    { label: 'Time', value: formatClock(run.activeS * 1000) },
    !cardio || far ? { label: run.sport === 'ride' ? 'Avg speed' : 'Avg pace', value: `${average.value} ${average.unit}` } : null,
    !cardio || run.ascentM > 0 ? { label: 'Climb', value: `${Math.round(run.ascentM)} m` } : null,
    cardio
      ? null
      : run.sport === 'ride'
        ? { label: 'Fastest 5 km', value: fastest ? `${splitRate(fastest).value} km/h` : '–' }
        : { label: 'Fastest km', value: fastest ? splitRate(fastest).value : '–' },
    { label: 'Calories', value: calories != null ? `${calories} kcal` : '–' },
    run.avgHr ? { label: 'Avg HR', value: `${run.avgHr} bpm` } : null,
    run.maxHr ? { label: 'Max HR', value: `${run.maxHr} bpm` } : null,
    run.load ? { label: 'Load', value: String(run.load) } : null,
  ].filter((x): x is { label: string; value: string } => x !== null);
  const hr = run.hrSeries.map(([t, bpm]) => ({ x: t, y: bpm, label: formatClock(t * 1000) }));

  return (
    <View style={styles.screen}>
      <ScreenHeader
        modal
        left={<IconButton name="close" size={28} onPress={() => navigation.goBack()} accessibilityLabel="close" />}
        title={imported ? title : sport.label}
        right={<IconButton name="ellipsis-horizontal-circle-outline" onPress={menu} accessibilityLabel={`${sport.noun} options`} />}
      />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.when}>
          {formatDayTitle(run.date)} · {time}
        </Text>
        {imported ? (
          <View style={styles.source}>
            <Ionicons name="cloud-download-outline" size={14} color={colors.textMuted} />
            <Text style={styles.sourceText} numberOfLines={1}>
              {[cardio ? labelOf(run.sport, run.activityType) : null, 'from intervals.icu', run.device].filter(Boolean).join(' · ')}
            </Text>
          </View>
        ) : null}
        {region ? (
          <View style={styles.mapWrap}>
            {HAS_MAP_TILES ? (
              <MapView style={styles.map} userInterfaceStyle="dark" initialRegion={region} pitchEnabled={false} rotateEnabled={false}>
                {segments.map((coords, i) =>
                  coords.length > 1 ? <Polyline key={i} coordinates={coords} strokeColor={colors.accent} strokeWidth={5} lineCap="round" lineJoin="round" /> : null,
                )}
                {start ? (
                  <Marker coordinate={{ latitude: start.lat, longitude: start.lon }} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false}>
                    <View style={[styles.pin, { backgroundColor: colors.green }]} />
                  </Marker>
                ) : null}
                {end ? (
                  <Marker coordinate={{ latitude: end.lat, longitude: end.lon }} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false}>
                    <View style={[styles.pin, styles.endPin]} />
                  </Marker>
                ) : null}
              </MapView>
            ) : (
              <RouteSketch points={run.route} style={styles.map} />
            )}
          </View>
        ) : null}

        <View style={styles.grid}>
          {stats.map((s) => (
            <View key={s.label} style={styles.cell}>
              <Text style={styles.cellValue}>{s.value}</Text>
              <Text style={styles.cellLabel}>{s.label}</Text>
            </View>
          ))}
        </View>

        {hr.length > 1 ? (
          <View style={styles.hrWrap}>
            <Text style={[styles.section, styles.hrTitle]}>Heart rate</Text>
            <LineChart points={hr} dots={false} format={(y) => `${Math.round(y)} bpm`} axisFormat={(y) => String(Math.round(y))} color={colors.red} height={160} />
          </View>
        ) : null}

        {zoneTotal > 0 ? (
          <View style={styles.splits}>
            <Text style={styles.section}>Heart-rate zones</Text>
            {zones.map((secs, i) => {
              const share = secs / zoneTotal;
              return (
                <View key={i} style={styles.splitRow}>
                  <Text style={styles.splitKm}>Z{i + 1}</Text>
                  <View style={styles.barTrack}>
                    <View style={[styles.bar, { width: `${Math.round(share * 100)}%`, backgroundColor: ZONE_COLORS[Math.min(i, ZONE_COLORS.length - 1)] }]} />
                  </View>
                  <Text style={styles.zoneTime}>{formatClock(secs * 1000)}</Text>
                  <Text style={styles.zoneShare}>{Math.round(share * 100)}%</Text>
                </View>
              );
            })}
          </View>
        ) : null}

        {cardio ? null : (
          <View style={styles.splits}>
            <Text style={styles.section}>{run.sport === 'ride' ? 'Splits · every 5 km, km/h' : 'Splits · per km'}</Text>
            {splits.length === 0 ? (
              <Text style={styles.empty}>{run.sport === 'ride' ? 'Splits start at the first 5 km.' : 'Splits start at the first full kilometre.'}</Text>
            ) : (
              splits.map((s, i) => {
                // The bar's length shows pace at a glance: the fastest kilometre is the longest.
                const share = slowest === fastest ? 1 : 0.35 + (0.65 * (slowest - s)) / (slowest - fastest);
                return (
                  <View key={i} style={styles.splitRow}>
                    <Text style={styles.splitKm}>{(i + 1) * sport.splitKm}</Text>
                    <View style={styles.barTrack}>
                      <View style={[styles.bar, { width: `${Math.round(share * 100)}%` }, s === fastest && styles.barBest]} />
                    </View>
                    <Text style={[styles.splitPace, s === fastest && styles.best]}>{splitRate(s).value}</Text>
                    {s === fastest && splits.length > 1 ? <Ionicons name="flash" size={14} color={colors.green} /> : <View style={styles.flashSpace} />}
                  </View>
                );
              })
            )}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.md, gap: spacing.md, paddingBottom: spacing.xl * 2 },
  when: { color: colors.textMuted, fontSize: 15 },
  source: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: -spacing.sm },
  sourceText: { color: colors.textMuted, fontSize: 13, flexShrink: 1 },
  hrWrap: { gap: spacing.sm },
  hrTitle: { paddingHorizontal: spacing.xs },
  zoneTime: { width: 56, textAlign: 'right', color: colors.text, fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] },
  zoneShare: { width: 40, textAlign: 'right', color: colors.textMuted, fontSize: 13, fontVariant: ['tabular-nums'] },
  mapWrap: { height: 260, borderRadius: radius.md, overflow: 'hidden' },
  map: { flex: 1 },
  pin: { width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderColor: colors.bg },
  endPin: { backgroundColor: colors.text, borderColor: colors.accent, borderWidth: 3 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', backgroundColor: colors.card, borderRadius: radius.md, paddingVertical: spacing.sm },
  cell: { width: '33.33%', alignItems: 'center', paddingVertical: spacing.sm, gap: 2 },
  cellValue: { color: colors.text, fontSize: 19, fontWeight: '700', fontVariant: ['tabular-nums'] },
  cellLabel: { color: colors.textMuted, fontSize: 12, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.4 },
  splits: { backgroundColor: colors.card, borderRadius: radius.md, padding: spacing.md, gap: spacing.sm },
  section: { color: colors.textMuted, fontSize: 13, fontWeight: '700', textTransform: 'uppercase' },
  empty: { color: colors.textMuted, fontSize: 14 },
  splitRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  splitKm: { width: 32, color: colors.textMuted, fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] },
  barTrack: { flex: 1, height: 10, borderRadius: 5, backgroundColor: colors.bg, overflow: 'hidden' },
  bar: { height: 10, borderRadius: 5, backgroundColor: colors.accent },
  barBest: { backgroundColor: colors.green },
  splitPace: { width: 48, textAlign: 'right', color: colors.text, fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] },
  best: { color: colors.green },
  flashSpace: { width: 14 },
});
