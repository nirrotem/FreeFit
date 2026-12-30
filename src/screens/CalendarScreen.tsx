import { Ionicons } from '@expo/vector-icons';
import { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { EmptyState } from '../components/EmptyState';
import { IconButton } from '../components/IconButton';
import { showMenu } from '../components/menu';
import { TipScope } from '../components/TipHost';
import { TipTarget } from '../components/TipTarget';
import { tipDone } from '../state/tips';
import { PrimaryButton } from '../components/PrimaryButton';
import { ScreenHeader } from '../components/ScreenHeader';
import { useLiveQuery } from '../db/live';
import { getDayPreview, type DayPreview } from '../db/repo/dayPreview';
import { getMonthMarkers, type DayMarker } from '../db/repo/workouts';
import { colorFor } from '../db/repo/categories';
import { formatDayTitle, formatMonthTitle, monthGrid, monthKey, relativeLabel, todayKey } from '../domain/dates';
import type { CalendarMark, RootScreenProps } from '../navigation/types';
import { setSelectedDate, useSelectedDate } from '../state/selectedDate';
import { colors, radius, spacing } from '../theme';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const KINDS: CalendarMark[] = ['workout', 'stretch', 'yoga', 'hiit'];
const TITLES: Record<CalendarMark, string> = { workout: 'Workouts', stretch: 'Stretching', yoga: 'Yoga', hiit: 'Cardio' };
const ICONS: Record<CalendarMark, 'barbell-outline' | 'body-outline' | 'flower-outline' | 'fitness-outline'> = {
  workout: 'barbell-outline',
  stretch: 'body-outline',
  yoga: 'flower-outline',
  hiit: 'fitness-outline',
};
const EMPTY: Record<CalendarMark, string> = { workout: 'No workout logged', stretch: 'No stretching logged', yoga: 'No yoga logged', hiit: 'No cardio logged' };

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * The month view. It shows everything logged (workouts, stretching, yoga and cardio, what a watch
 * recorded included); the title narrows it. Tapping a day previews what was logged there
 * (template name and items); "Go to day" then opens it on the day screen.
 */
export function CalendarScreen({ navigation, route }: RootScreenProps<'Calendar'>) {
  const { kind } = route.params;
  const selected = useSelectedDate();
  const today = todayKey();
  const [picked, setPicked] = useState(selected);
  // Tapping a day scrolls its preview into view, since the month grid fills the screen.
  const scroller = useRef<ScrollView>(null);
  const previewY = useRef(0);
  const pick = (date: string) => {
    setPicked(date);
    requestAnimationFrame(() => scroller.current?.scrollTo({ y: Math.max(0, previewY.current - 80), animated: true }));
  };
  // Everything is shown to start with; the title narrows it down.
  const [kinds, setKinds] = useState<CalendarMark[]>([...KINDS]);
  // The day's preview lists the tab it was opened from first.
  const order = [kind, ...KINDS.filter((k) => k !== kind)];
  const [{ year, month }, setMonth] = useState(monthKey(selected));
  const { markers, previews } = useLiveQuery(
    () => ({
      markers: getMonthMarkers(year, month),
      previews: order.filter((k) => kinds.includes(k)).map((k) => ({ kind: k, preview: getDayPreview(k, picked) })),
    }),
    [year, month, kinds.join(), picked, kind],
  );
  const shown = previews.filter((p) => p.preview !== null) as { kind: CalendarMark; preview: DayPreview }[];

  /** The title is a picker: untick a kind to hide it, or tick it again to bring it back. */
  const pickKinds = () => {
    tipDone('calendarKinds');
    showMenu('Show on the calendar', [
      ...KINDS.map((k) => ({
        label: `${kinds.includes(k) ? '✓ ' : ''}${TITLES[k]}`,
        onPress: () => setKinds((prev) => (prev.includes(k) ? (prev.length > 1 ? prev.filter((x) => x !== k) : prev) : [...prev, k])),
      })),
      { label: 'Show everything', onPress: () => setKinds([...KINDS]) },
    ]);
  };

  const shift = (n: number) => {
    const d = new Date(year, month - 1 + n, 1);
    setMonth({ year: d.getFullYear(), month: d.getMonth() + 1 });
  };

  const goTo = (date: string) => {
    setSelectedDate(date);
    navigation.goBack();
  };

  /**
   * A dot per thing logged that day, in the kinds currently shown. They wrap onto a second line
   * rather than spilling into the neighbouring day, so a day with a workout, stretches and HIIT
   * shows all three.
   */
  const dotsFor = (m: DayMarker | undefined) => {
    if (!m) return null;
    const dots = [];
    if (kinds.includes('workout')) dots.push(...m.categories.slice(0, 4).map((c) => <View key={c} style={[styles.dot, { backgroundColor: colorFor('exercise', c) }]} />));
    // Stretching, yoga and HIIT get an icon rather than a dot: their colours are shared with
    // exercise categories (green is also Back, orange also Shoulders), so on "Everything" a
    // plain green dot couldn't say which it meant.
    if (kinds.includes('stretch') && m.stretch) dots.push(<Ionicons key="s" name="body" size={9} color={colors.green} style={styles.mark} />);
    if (kinds.includes('yoga') && m.yoga) dots.push(<Ionicons key="y" name="flower" size={9} color={colors.pink} style={styles.mark} />);
    if (kinds.includes('hiit') && m.hiit) dots.push(<Ionicons key="h" name="fitness" size={9} color={colors.orange} style={styles.mark} />);
    return dots;
  };

  return (
    <TipScope>
      <View style={styles.screen}>
        <ScreenHeader
          modal
          left={<IconButton name="close" size={28} onPress={() => navigation.goBack()} accessibilityLabel="close" />}
          title={
            <TipTarget id="calendarKinds">
              <Pressable onPress={pickKinds} hitSlop={8} accessibilityRole="button" accessibilityLabel="choose what to show" style={({ pressed }) => [styles.titleBtn, pressed && styles.pressed]}>
                <Text style={styles.titleText}>{kinds.length === KINDS.length ? 'Everything' : kinds.map((k) => TITLES[k]).join(' + ')}</Text>
                <Ionicons name="chevron-down" size={16} color={colors.textMuted} />
              </Pressable>
            </TipTarget>
          }
          right={
            // Only workouts have charts; with them hidden there is nothing useful to put here.
            kinds.includes('workout') ? (
              <TipTarget id="charts">
                <IconButton
                  name="stats-chart"
                  onPress={() => {
                    tipDone('charts');
                    navigation.navigate('Progress', {});
                  }}
                  accessibilityLabel="progress"
                />
              </TipTarget>
            ) : undefined
          }
        />
        <ScrollView ref={scroller} contentContainerStyle={styles.content}>
          <View style={styles.monthRow}>
            <IconButton name="chevron-back" color={colors.accent} size={28} onPress={() => shift(-1)} accessibilityLabel="previous month" />
            <Text style={styles.monthTitle}>{formatMonthTitle(year, month)}</Text>
            <IconButton name="chevron-forward" color={colors.accent} size={28} onPress={() => shift(1)} accessibilityLabel="next month" />
          </View>

          <View style={styles.weekRow}>
            {WEEKDAYS.map((d) => (
              <Text key={d} style={styles.weekday}>
                {d}
              </Text>
            ))}
          </View>

          {monthGrid(year, month).map((week, i) => (
            <View key={i} style={styles.weekRow}>
              {week.map((date, j) => {
                if (!date) return <View key={j} style={styles.cell} />;
                const isPicked = date === picked;
                const isToday = date === today;
                return (
                  <Pressable key={date} onPress={() => pick(date)} style={({ pressed }) => [styles.cell, pressed && styles.pressed]}>
                    <View style={[styles.dayCircle, isPicked && styles.daySelected]}>
                      <Text style={[styles.day, isToday && styles.dayToday, isPicked && styles.dayTextSelected]}>{Number(date.slice(-2))}</Text>
                    </View>
                    <View style={styles.dots}>{dotsFor(markers[date])}</View>
                  </Pressable>
                );
              })}
            </View>
          ))}

          <View style={styles.preview} onLayout={(e) => (previewY.current = e.nativeEvent.layout.y)}>
            <View style={styles.previewHeader}>
              <Text style={styles.previewDate}>{capitalise(relativeLabel(picked))}</Text>
              <Text style={styles.previewSub}>{formatDayTitle(picked)}</Text>
            </View>
            {shown.length > 0 ? (
              shown.map(({ kind: k, preview }) => (
                <View key={k}>
                  <View style={styles.previewTitleRow}>
                    <Ionicons name={ICONS[k]} size={18} color={colors.accent} />
                    <Text style={styles.previewTitle}>{preview.title}</Text>
                    <Text style={styles.previewCount}>
                      {preview.doneCount}/{preview.lines.length} done
                    </Text>
                  </View>
                  {preview.lines.map((l) => (
                    <View key={l.key} style={styles.line}>
                      <Ionicons name={l.done ? 'checkmark-circle' : 'ellipse-outline'} size={18} color={l.done ? colors.accent : colors.textMuted} />
                      <Text style={styles.lineLabel} numberOfLines={1}>
                        {l.label}
                      </Text>
                      <Text style={styles.lineSub} numberOfLines={1}>
                        {l.sub}
                      </Text>
                    </View>
                  ))}
                </View>
              ))
            ) : (
              <EmptyState
                icon="bed-outline"
                title={kinds.length === 1 ? EMPTY[kinds[0]] : 'Nothing logged'}
                hint={picked === today ? undefined : 'Go to the day to log something.'}
                compact
              />
            )}
            <View style={styles.previewButton}>
              <PrimaryButton label={picked === selected ? 'Back to day' : 'Go to day'} icon="arrow-forward" onPress={() => goTo(picked)} />
            </View>
          </View>
        </ScrollView>
      </View>
    </TipScope>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.md, gap: spacing.sm, paddingBottom: spacing.xl * 2 },
  monthRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  monthTitle: { color: colors.text, fontSize: 20, fontWeight: '700' },
  titleBtn: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  titleText: { color: colors.text, fontSize: 17, fontWeight: '700' },
  weekRow: { flexDirection: 'row' },
  weekday: { flex: 1, textAlign: 'center', color: colors.textMuted, fontSize: 13, fontWeight: '600', paddingVertical: spacing.xs },
  cell: { flex: 1, alignItems: 'center', paddingVertical: spacing.xs, gap: 4, minHeight: 62 },
  pressed: { opacity: 0.6 },
  dayCircle: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  daySelected: { backgroundColor: colors.accent },
  day: { color: colors.text, fontSize: 17 },
  dayToday: { color: colors.accent, fontWeight: '700' },
  dayTextSelected: { color: colors.text },
  // Wrapping keeps a busy day inside its own column instead of running into the next one.
  dots: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', alignSelf: 'stretch', gap: 3, paddingHorizontal: 2 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  mark: { marginTop: -1.5, marginHorizontal: -1 },
  preview: { marginTop: spacing.md, backgroundColor: colors.card, borderRadius: radius.md, overflow: 'hidden' },
  previewButton: { paddingVertical: spacing.md },
  previewHeader: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.md, backgroundColor: colors.cardHeader },
  previewDate: { color: colors.text, fontSize: 17, fontWeight: '700' },
  previewSub: { color: colors.textMuted, fontSize: 14, flex: 1 },
  previewTitleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingTop: spacing.md, paddingBottom: spacing.xs },
  previewTitle: { flex: 1, color: colors.text, fontSize: 16, fontWeight: '600' },
  previewCount: { color: colors.textMuted, fontSize: 13 },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: 6 },
  lineLabel: { flex: 1, color: colors.text, fontSize: 15 },
  lineSub: { color: colors.textMuted, fontSize: 13, maxWidth: '45%' },
});
