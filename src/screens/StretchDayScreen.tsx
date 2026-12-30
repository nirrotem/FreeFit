import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import { ScrollViewContainer } from 'react-native-reorderable-list';
import { clipsFor, StretchVideo, type VideoStep } from '../components/StretchVideo';
import { DraggableCards } from '../components/DraggableCards';
import { DragHint } from '../components/DragHint';
import { TipTarget } from '../components/TipTarget';
import { DateNav } from '../components/DateNav';
import { DayTitle } from '../components/DayTitle';
import { EmptyState } from '../components/EmptyState';
import { YogaOnDay } from '../components/RunCard';
import { showMenu } from '../components/menu';
import { AddRow } from '../components/AddRow';
import { ScreenHeader } from '../components/ScreenHeader';
import { StretchRow } from '../components/StretchRow';
import { HeaderLeft } from '../components/HeaderLeft';
import { TimerButton } from '../components/TimerButton';
import { useLiveQuery } from '../db/live';
import {
  getStretchItems,
  getStretchSession,
  getStretchTemplateItems,
  listStretchTemplates,
  lockInStretchTemplate,
  removeStretchItem,
  setStretchItemDone,
  setStretchItemReps,
  setStretchSideDone,
  type StretchItem,
} from '../db/repo/stretches';
import { yogaOn } from '../db/repo/runs';
import { setOrder } from '../db/repo/templates';
import { chooseTemplateFor } from '../domain/chooseTemplate';
import { suggestedStretchTemplateForDate } from '../domain/cycle';
import { todayKey } from '../domain/dates';
import { colorFor } from '../db/repo/categories';
import { useSelectedDate } from '../state/selectedDate';
import { tipDone } from '../state/tips';
import { colors, radius, spacing } from '../theme';
import { say } from '../timer/speech';
import { afterTone, holdAudio, playTone, releaseAudio, startSequence, startTimer, stopTimer, useTimer } from '../timer/store';

/** The audio hold auto mode keeps for as long as it runs (see `holdAudio`). */
const AUTO_AUDIO = 'stretch-auto';

const tagFor = (itemId: number) => `stretch:${itemId}`;
/** One leg of a stretch in auto mode: what to say, what to show, how long to hold, what to bank. */
type Phase = { announce: string; label: string; seconds: number; side: 'left' | 'right' | null; done: () => void };
/** The count-in after the stretch has been announced. */
const LEAD_IN = 3;
const SIDES = { R: 'Right', L: 'Left' } as const;

/** Splits a running timer's tag back into the item it belongs to and (for two-sided) which side. */
function parseTag(tag: string | null): { itemId: number; side?: 'Right' | 'Left' } | null {
  const m = tag?.match(/^stretch:(\d+)(?::([RL]))?$/);
  if (!m) return null;
  return { itemId: Number(m[1]), side: m[2] ? SIDES[m[2] as 'R' | 'L'] : undefined };
}

export function StretchDayScreen() {
  const navigation = useNavigation();
  const date = useSelectedDate();
  const timer = useTimer();
  const isToday = date === todayKey();
  const [auto, setAuto] = useState(false);
  // True only while a counted stretch is on the floor: the chain is genuinely waiting for a tap,
  // as opposed to the second or two it spends announcing and counting in the next one.
  const [awaitingTap, setAwaitingTap] = useState(false);
  /** The filmed leg Auto mode is on, if the stretch has video (see `StretchVideo`). */
  const [video, setVideo] = useState<{ name: string; side: 'left' | 'right' | null; step: VideoStep } | null>(null);
  const [dragging, setDragging] = useState(false);
  // Auto mode walks the list itself; the queue is held in a ref so the chain isn't rebuilt on every render.
  const queue = useRef<StretchItem[]>([]);
  // Bumped whenever the chain moves on or stops, so a spoken announcement that is still finishing
  // can tell it has been overtaken and shouldn't start its countdown.
  const runId = useRef(0);

  const { session, items, suggestion, suggestedItems, templateCount, yogaCount } = useLiveQuery(() => {
    const session = getStretchSession(date);
    const items = session ? getStretchItems(session.id) : [];
    const suggestion = isToday && !session?.templateId ? suggestedStretchTemplateForDate(date) : null;
    return {
      session,
      items,
      suggestion,
      suggestedItems: suggestion ? getStretchTemplateItems(suggestion.id) : [],
      templateCount: listStretchTemplates().length,
      // A day with yoga on it isn't a day with nothing on it.
      yogaCount: yogaOn(date).length,
    };
  }, [date, isToday]);

  const active = parseTag(timer.running ? timer.tag : null);

  /**
   * Tap on a stretch: toggle its timer; on completion it ticks itself. A two-sided stretch runs
   * half the time for the left side and beeps; the next tap runs the right side. The finished
   * left side is remembered on the item, so stopping part-way through the right side keeps it.
   */
  const run = (item: Pick<StretchItem, 'id' | 'name' | 'seconds' | 'reps' | 'twoSided' | 'sideDone'>) => {
    tipDone('stretchPlay');
    if (item.reps > 0) {
      // Counted, not held: the tap is the "done", and in auto mode it releases the queue.
      setStretchItemDone(item.id, true);
      if (auto && queue.current[0]?.id === item.id) {
        // The tap ends this one, so ring it out; the next announcement waits for the bell.
        void playTone();
        runAuto(queue.current.slice(1));
      }
      return;
    }
    if (active?.itemId === item.id) {
      stopTimer();
      // Nothing completed yet → treat like un-ticking, so a lock-in you back out of is reversed.
      if (!item.sideDone) setStretchItemDone(item.id, false);
      return;
    }
    const finish = () => setStretchItemDone(item.id, true);
    if (!item.twoSided) {
      startTimer(item.seconds, { tag: tagFor(item.id), label: item.name, title: `${item.name} done`, onComplete: finish });
      return;
    }
    const half = Math.max(5, Math.round(item.seconds / 2));
    if (!item.sideDone) {
      startTimer(half, {
        tag: `${tagFor(item.id)}:L`,
        label: `${item.name} · left`,
        title: `${item.name}, left side done, tap for the right`,
        onComplete: () => setStretchSideDone(item.id),
      });
    } else {
      startTimer(half, { tag: `${tagFor(item.id)}:R`, label: `${item.name} · right`, title: `${item.name} done`, onComplete: finish });
    }
  };

  /** A one-sided stretch is a single hold; a two-sided one is a hold per side, announced separately. */
  const phasesFor = (item: StretchItem): Phase[] => {
    if (!item.twoSided) {
      return [{ announce: `Next, ${item.name}`, label: item.name, seconds: item.seconds, side: null, done: () => setStretchItemDone(item.id, true) }];
    }
    const half = Math.max(5, Math.round(item.seconds / 2));
    return [
      { announce: `Next, ${item.name}, left side`, label: `${item.name} · left`, seconds: half, side: 'left', done: () => setStretchSideDone(item.id) },
      { announce: 'Swap sides', label: `${item.name} · right`, seconds: half, side: 'right', done: () => setStretchItemDone(item.id, true) },
    ];
  };

  /**
   * Auto mode: run the list hands-free. Every leg follows the same shape. The bell that ended the
   * one before is allowed to finish ringing, then the stretch is named in full, then a three second
   * count-in, then the hold. Counted stretches can't be timed, so the chain waits there for a tap.
   */
  const runAuto = (rest: StretchItem[]) => {
    queue.current = rest;
    const item = rest[0];
    if (!item) {
      setAuto(false);
      setVideo(null);
      releaseAudio(AUTO_AUDIO);
      return;
    }
    const mine = ++runId.current;
    setAwaitingTap(item.reps > 0);
    if (item.reps > 0) {
      setVideo(null);
      // Nothing to time: name it and wait for the tap that marks it done.
      afterTone(() => {
        if (runId.current !== mine) return;
        say(`Next, ${item.name}. ${item.reps} reps${item.twoSided ? ' each side' : ''}. Tap when you're done.`);
      });
      return;
    }
    runPhase(item, phasesFor(item), 0, mine);
  };

  /**
   * One leg of a stretch: wait out the bell, announce it, count in, hold. A two-sided stretch is
   * two legs, so the swap gets its own announcement and count-in rather than being called out
   * over the top of the bell.
   */
  const runPhase = (item: StretchItem, phases: Phase[], index: number, mine: number) => {
    const phase = phases[index];
    const last = index === phases.length - 1;
    afterTone(() => {
      if (runId.current !== mine) return;
      // The video (if it was filmed) waits in the home pose while the stretch is named, moves into
      // it during the count-in, so it's there by "Go", and holds until the bell.
      setVideo({ name: item.name, side: phase.side, step: 'ready' });
      // The name is spoken in full, however long it is, and only then does the count-in start,
      // so "Saddle Archer (Shoulders)" is never cut short by "three".
      say(phase.announce, () => {
        if (runId.current !== mine) return;
        setVideo((v) => v && { ...v, step: 'in' });
        startSequence(
          [
            { label: `Next: ${phase.label}`, seconds: LEAD_IN, kind: 'rest' as const, countdown: true, silentEnd: true },
            { label: phase.label, seconds: phase.seconds, kind: 'work' as const, say: 'Go' },
          ],
          {
            tag: tagFor(item.id),
            title: last ? `${item.name} done` : `${item.name}, swap sides`,
            sayOnComplete: last && queue.current.length === 1 ? 'Routine complete. Nice work.' : undefined,
            onComplete: () => {
              setVideo((v) => v && { ...v, step: 'out' });
              phase.done();
              if (runId.current !== mine) return;
              if (last) runAuto(queue.current.slice(1));
              else runPhase(item, phases, index + 1, mine);
            },
          },
        );
      });
    });
  };

  const toggleAuto = () => {
    tipDone('stretchAuto');
    if (auto) {
      releaseAudio(AUTO_AUDIO);
      setAuto(false);
      setVideo(null);
      setAwaitingTap(false);
      runId.current++; // an announcement still being read must not start its countdown
      stopTimer();
      queue.current = [];
      return;
    }
    setAuto(true);
    // The steps of the routine are separate countdowns with a bell and an announcement between
    // them; holding the audio session for the whole run keeps the app awake through those gaps
    // when the phone is locked or another app is in front.
    holdAudio(AUTO_AUDIO);
    // Pressing play on a day that isn't locked in yet starts the suggested routine: materialise
    // it first, the same thing ticking one of its stretches does.
    let list = items;
    if (list.length === 0 && suggestion) {
      lockInStretchTemplate(date, suggestion.id);
      const locked = getStretchSession(date);
      list = locked ? getStretchItems(locked.id) : [];
    }
    runAuto(list.filter((i) => !i.done));
  };

  const lockInAndRun = (index: number) => {
    if (!suggestion) return;
    const ids = lockInStretchTemplate(date, suggestion.id);
    const item = suggestedItems[index];
    if (ids[index] !== undefined) run({ ...item, id: ids[index], sideDone: false });
  };

  /** The banner doubles as a picker until the day is locked in. */
  const pickTemplate = () => {
    const others = listStretchTemplates().filter((t) => t.id !== suggestion?.id);
    if (others.length === 0) return;
    showMenu(
      'Routine for today',
      others.map((t) => ({ label: t.name, onPress: () => chooseTemplateFor('stretch', date, t.id, t.name) })),
    );
  };

  const itemMenu = (item: StretchItem) =>
    showMenu(item.name, [
      { label: 'Change hold time', onPress: () => navigation.navigate('StretchItemForm', { kind: 'day', itemId: item.id }) },
      item.reps > 0
        ? { label: 'Hold for a time instead', onPress: () => setStretchItemReps(item.id, 0) }
        : { label: 'Count reps instead', onPress: () => setStretchItemReps(item.id, 30) },
      { label: 'Remove', destructive: true, onPress: () => removeStretchItem(item.id) },
    ]);


  const autoRow = (
    <TipTarget id="stretchAuto" style={styles.autoWrap}>
      <Pressable onPress={toggleAuto} style={({ pressed }) => [styles.autoRow, auto && styles.autoRowOn, pressed && styles.pressed]} accessibilityRole="button">
        <Ionicons name={auto ? 'stop-circle' : 'play-circle'} size={22} color={auto ? colors.red : colors.accent} />
        <Text style={styles.autoText}>
          {!auto
            ? 'Auto mode · run the routine hands-free'
            : timer.running
              ? `${timer.label ?? 'Running'} · tap to stop`
              : awaitingTap
                ? 'Waiting for you to finish that one'
                : 'Lining up the next one…'}
        </Text>
      </Pressable>
    </TipTarget>
  );

  return (
    <View style={styles.screen}>
      <ScreenHeader
        left={<HeaderLeft onPlans={() => navigation.navigate('StretchTemplates')} plansLabel="stretch templates" />}
        title={<DayTitle kind="stretch" />}
        right={<TimerButton />}
      />
      <DateNav />

      <ScrollViewContainer contentContainerStyle={styles.content}>
        {session?.templateName ? (
          <View style={styles.banner}>
            <Ionicons name="lock-closed" size={14} color={colors.textMuted} />
            <Text style={styles.bannerText}>
              <Text style={styles.bannerName}>{session.templateName}</Text> locked in · tap a stretch to start
            </Text>
          </View>
        ) : null}

        {items.length > 0 ? (
          <>
            {auto && video && clipsFor(video.name, video.side) ? (
              <StretchVideo key={`${video.name}:${video.side}`} clips={clipsFor(video.name, video.side)!} step={video.step} />
            ) : null}
            {autoRow}
          <DraggableCards
            onDragChange={(on) => {
              if (on) tipDone('itemHold');
              setDragging(on);
            }}
            onReorder={(ids) => setOrder('stretch_items', ids)}
            cards={items.map((item, index) => ({
              ids: [item.id],
              onHold: () => {
                tipDone('itemHold');
                itemMenu(item);
              },
              render: (_dragging, drag) => (
                <TipTarget id="stretchPlay" enabled={index === 0} style={styles.card}>
                  <TipTarget id="itemHold" enabled={index === 0}>
                    <StretchRow
                      onLongPress={drag}
                      name={item.name}
                      color={colorFor('stretch', item.area)}
                      area={item.area}
                      seconds={item.seconds}
                      reps={item.reps}
                      twoSided={item.twoSided}
                      done={item.done}
                      sideDone={item.sideDone}
                      remaining={active?.itemId === item.id ? timer.remaining : undefined}
                      side={active?.itemId === item.id ? active.side : undefined}
                      onPress={() => run(item)}
                      onToggleDone={() => setStretchItemDone(item.id, !item.done)}
                      onMenu={() => itemMenu(item)}
                    />
                  </TipTarget>
                </TipTarget>
              ),
            }))}
          />
          </>
        ) : null}

        {suggestion ? (
          <>
            <Pressable
              onPress={pickTemplate}
              accessibilityRole="button"
              accessibilityLabel="change today's routine"
              style={({ pressed }) => [styles.banner, pressed && styles.bannerPressed]}
            >
              <Ionicons name="arrow-forward-circle" size={16} color={colors.accent} />
              <Text style={styles.bannerText}>
                Up next: <Text style={styles.bannerName}>{suggestion.name}</Text> · tap a stretch to start
              </Text>
              {templateCount > 1 ? <Ionicons name="swap-horizontal" size={18} color={colors.accent} /> : null}
            </Pressable>
            {suggestedItems.length === 0 ? (
              <EmptyState icon="body-outline" title={`"${suggestion.name}" is empty`} hint="Add stretches from the templates screen." />
            ) : (
              autoRow
            )}
            {suggestedItems.length === 0 ? null : (
              <View style={styles.card}>
                {suggestedItems.map((item, index) => (
                  <TipTarget key={`t${item.id}`} id="stretchPlay" enabled={index === 0}>
                    <StretchRow
                      name={item.name}
                      color={colorFor('stretch', item.area)}
                      area={item.area}
                      seconds={item.seconds}
                      reps={item.reps}
                      twoSided={item.twoSided}
                      faded
                      onPress={() => lockInAndRun(index)}
                    />
                  </TipTarget>
                ))}
              </View>
            )}
          </>
        ) : null}

        {items.length === 0 && !suggestion ? (
          templateCount === 0 && isToday ? (
            <EmptyState
              icon="body-outline"
              title="No stretch routines yet"
              hint="Have some built from a few questions, or tap the list icon (top left) to write your own."
              action={{ label: 'Build me a plan', onPress: () => navigation.navigate('Onboarding', { only: 'stretch' }) }}
            />
          ) : yogaCount === 0 ? (
            <EmptyState icon="bed-outline" title="No stretching logged" hint="Add a stretch below." />
          ) : null
        ) : null}

        <YogaOnDay date={date} />

        <AddRow label="Add stretch" onAdd={() => navigation.navigate('StretchPicker', { target: { kind: 'day', date } })} />
        {items.length > 1 ? (
          <DragHint dragging={dragging} style={styles.dragHint} hint="Hold a stretch to drag it into place, or hold and let go for its options." />
        ) : null}
      </ScrollViewContainer>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { paddingVertical: spacing.md, gap: spacing.md, paddingBottom: spacing.xl * 2 },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.sm,
    backgroundColor: colors.card,
  },
  bannerText: { flex: 1, color: colors.textMuted, fontSize: 14 },
  // The margin sits on the wrapper so the first-run tip's ring hugs the bar itself.
  autoWrap: { marginHorizontal: spacing.md },
  autoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.sm,
    backgroundColor: colors.card,
  },
  autoRowOn: { backgroundColor: colors.cardHeader },
  bannerPressed: { backgroundColor: colors.cardHeader },
  dragHint: { color: colors.textMuted, fontSize: 13, textAlign: 'center', paddingHorizontal: spacing.md },
  autoText: { flex: 1, color: colors.text, fontSize: 14, fontWeight: '600' },
  pressed: { opacity: 0.6 },
  bannerName: { color: colors.text, fontWeight: '700' },
  card: { backgroundColor: colors.card, borderRadius: radius.md, marginHorizontal: spacing.md, overflow: 'hidden' },
});
