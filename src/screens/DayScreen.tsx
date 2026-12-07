import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
// gesture-handler's ScrollView yields to the row drag in rearrange mode; the plain one cancels it.
import { ScrollView } from 'react-native-gesture-handler';
import { DateNav } from '../components/DateNav';
import { DayTitle } from '../components/DayTitle';
import { ScrollViewContainer } from 'react-native-reorderable-list';
import { DraggableCards } from '../components/DraggableCards';
import { DragHint } from '../components/DragHint';
import { EmptyState } from '../components/EmptyState';
import { ExerciseCard } from '../components/ExerciseCard';
import { showMenu } from '../components/menu';
import { AddRow } from '../components/AddRow';
import { ProgressionPicker } from '../components/ProgressionPicker';
import { VarietyPicker } from '../components/VarietyPicker';
import { ScreenHeader } from '../components/ScreenHeader';
import { SetRow } from '../components/SetRow';
import { SupersetGroup } from '../components/SupersetGroup';
import { supersetMenuOptions, tableSuperset } from '../components/supersetMenu';
import { joinNotes, restMenuOptions, restNote } from '../components/restMenu';
import { HeaderLeft } from '../components/HeaderLeft';
import { TimerButton } from '../components/TimerButton';
import { useLiveQuery } from '../db/live';
import { getFinalSetRestSeconds, getRestSeconds, getSupersetRestSeconds } from '../db/repo/settings';
import {
  getTemplateExerciseRest,
  linkSuperset,
  listTemplates,
  setExerciseVariety,
  setOrder,
  setProgression,
  setProgressionRule,
  setRepRange,
  swapTemplateExercise,
  unlinkSuperset,
} from '../db/repo/templates';
import { lastRunOf, type Swap } from '../db/repo/variety';
import { offerSwap } from '../components/swapMenu';
import { linkMenuOptions, linkNote } from '../components/linkMenu';
import {
  addSet,
  getWorkout,
  getWorkoutExercises,
  lockInTemplate,
  removeSet,
  removeWorkoutExercise,
  swapDayExercise,
  toggleSetDone,
  updateSet,
  type WorkoutExercise,
  type WorkoutSet,
} from '../db/repo/workouts';
import { chooseTemplateFor } from '../domain/chooseTemplate';
import { suggestedTemplateForDate } from '../domain/cycle';
import { formatDuration, todayKey } from '../domain/dates';
import { describeRule } from '../domain/progressionCore';
import { lockInSuggestion } from '../domain/lockIn';
import { finishWorkout } from '../domain/finishWorkout';
import { isFinished } from '../db/repo/finish';
import { PrimaryButton } from '../components/PrimaryButton';
import { groupBySuperset, restKindFor, restSecondsFor, type RestKind } from '../domain/ordering';
import { planTemplate, type PlannedExercise } from '../domain/progression';
import { useSelectedDate } from '../state/selectedDate';
import { tipDone } from '../state/tips';
import { colors, radius, spacing } from '../theme';
import { startTimer, stopRestTimer, stopTimer, useTimer } from '../timer/store';

export function DayScreen() {
  const navigation = useNavigation();
  const date = useSelectedDate();
  const [expandedSetId, setExpandedSetId] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [openProgression, setOpenProgression] = useState<number | null>(null);
  const isToday = date === todayKey();
  const timer = useTimer();
  // A timed set's clock runs on the shared timer, tagged with the set it belongs to.
  const runningSetId = timer.running && timer.tag?.startsWith('set:') ? Number(timer.tag.slice(4)) : null;
  useEffect(() => {
    setExpandedSetId(null);
    setOpenProgression(null);
  }, [date]);

  const { workout, exercises, suggestion, planned, templates, supersetRest, finished } = useLiveQuery(() => {
    const workout = getWorkout(date);
    const exercises = workout ? getWorkoutExercises(workout.id) : [];
    // Only today gets a suggestion, and only until a template is locked in for it.
    const suggestion = isToday && !workout?.templateId ? suggestedTemplateForDate(date) : null;
    const planned = suggestion ? planTemplate(suggestion.id, date) : [];
    return {
      workout,
      exercises,
      suggestion,
      planned,
      templates: listTemplates(),
      supersetRest: formatDuration(getSupersetRestSeconds()),
      finished: workout?.templateId ? isFinished(date) : false,
    };
  }, [date, isToday]);
  // Finishing needs a template behind the day and something done in it.
  const canFinish = !!workout?.templateId && exercises.some((e) => e.sets.some((st) => st.done));

  /** Apply the day's progression now and say what the templates hold for next time. */
  const finish = () => {
    const summary = finishWorkout(date);
    if (!summary) return;
    const body = summary.lines.length > 0 ? summary.lines.join('\n') : 'Nothing to move on this time: the templates keep their numbers.';
    Alert.alert(finished ? 'Templates updated' : 'Workout finished', summary.next ? `${body}\n\nNext up: ${summary.next}` : body);
  };
  const templateCount = templates.length;

  /** The banner is a picker until the day is locked in: choose any template instead of the suggestion. */
  const pickTemplate = () => {
    const others = templates.filter((t) => t.id !== suggestion?.id);
    if (others.length === 0) return;
    showMenu(
      'Workout for today',
      others.map((t) => ({ label: t.name, onPress: () => chooseTemplateFor('workout', date, t.id, t.name) })),
    );
  };

  /**
   * The last set of an exercise is followed by the walk to the next one; a superset by its partner.
   * `templateExerciseId` is the template row behind the exercise just ticked: its rest in that
   * workout, if it has one, sets the length (`restSecondsFor`). Read fresh, so a change made
   * mid-workout counts from the next set. Ad-hoc exercises (no row) use the timer's defaults.
   */
  const startRest = (kind: RestKind, templateExerciseId: number | null) => {
    const own = templateExerciseId === null ? null : getTemplateExerciseRest(templateExerciseId);
    const seconds = restSecondsFor(kind, own, {
      rest: getRestSeconds(),
      superset: getSupersetRestSeconds(),
      final: getFinalSetRestSeconds(),
    });
    if (kind === 'final') startTimer(seconds, { label: 'Rest', title: 'Next exercise', tag: 'final' });
    else if (kind === 'superset') startTimer(seconds, { label: 'Superset rest', title: 'Superset rest over', tag: 'superset' });
    else startTimer(seconds);
  };

  /** Ticking a set kicks off the rest timer; un-ticking one cancels it. */
  const tick = (ex: WorkoutExercise, set: WorkoutSet) => {
    tipDone('tick');
    toggleSetDone(set.id);
    if (set.done) return stopRestTimer();
    // The rule looks at the day as it stands after this tick.
    const after = exercises.map((e) =>
      e.id === ex.id ? { ...e, sets: e.sets.map((s) => (s.id === set.id ? { ...s, done: true } : s)) } : e,
    );
    startRest(restKindFor(after, ex.id), ex.templateExerciseId);
  };

  /**
   * A timed set's clock has run out (or was stopped): tick it and start the rest, exactly as a
   * tick by hand would. Read fresh from the database, since the clock outlives the render that
   * started it.
   */
  const finishTimedSet = (day: string, exerciseRowId: number, setId: number) => {
    const w = getWorkout(day);
    if (!w) return;
    const rows = getWorkoutExercises(w.id);
    const ex = rows.find((e) => e.id === exerciseRowId);
    if (!ex || ex.sets.find((st) => st.id === setId)?.done !== false) return;
    toggleSetDone(setId);
    const after = rows.map((e) => (e.id === ex.id ? { ...e, sets: e.sets.map((st) => (st.id === setId ? { ...st, done: true } : st)) } : e));
    startRest(restKindFor(after, ex.id), ex.templateExerciseId);
  };

  /** ▶ on a timed set: count its time down, then tick it. Stopping early logs what was done. */
  const playSet = (ex: WorkoutExercise, set: WorkoutSet) => {
    if (runningSetId === set.id) {
      const elapsed = Math.round(timer.duration - timer.remaining);
      stopTimer();
      // A few seconds is a mis-tap, not a set.
      if (elapsed >= 5) {
        updateSet(set.id, { reps: elapsed });
        finishTimedSet(date, ex.id, set.id);
      }
      return;
    }
    tipDone('setPlay');
    const day = date;
    startTimer(set.reps, {
      tag: `set:${set.id}`,
      label: ex.exerciseName,
      title: `${ex.exerciseName} done`,
      onComplete: () => finishTimedSet(day, ex.id, set.id),
    });
  };

  /** ▶ on the faded plan: the day is locked in first, then the real set is started. */
  const playPlanned = (templateExerciseId: number, setIndex: number) => {
    const ex = materialise().find((e) => e.templateExerciseId === templateExerciseId);
    const set = ex?.sets[setIndex];
    if (ex && set) playSet(ex, set);
  };

  const lockIn = (exerciseIndex: number, setIndex: number) => {
    if (!suggestion) return;
    tipDone('tick');
    lockInTemplate(date, suggestion.id, planned, { exerciseIndex, setIndex });
    const after = planned.map((te, i) => ({
      id: te.id,
      supersetGroup: te.supersetGroup,
      sets: te.planned.map((_, j) => ({ done: i === exerciseIndex && j === setIndex })),
    }));
    startRest(restKindFor(after, planned[exerciseIndex].id), planned[exerciseIndex].id);
  };

  /** Put the swap on the day's row and, when it came from a template, in the template's slot too. */
  const applySwap = (ex: WorkoutExercise, sw: Swap) => {
    swapDayExercise(ex.id, sw.to.exerciseId, { weight: sw.weight, reps: sw.reps });
    if (ex.templateExerciseId !== null && workoutTemplateId() !== null) {
      swapTemplateExercise(
        ex.templateExerciseId,
        { exerciseId: sw.to.exerciseId, repMin: sw.repMin, repMax: sw.repMax },
        { weight: sw.weight, reps: sw.reps },
        // Today's run is the first of the new exercise, so progression starts after the one before.
        { from: sw.from, since: date, progressedFrom: lastRunBefore() },
      );
    }
  };
  const workoutTemplateId = () => getWorkout(date)?.templateId ?? null;
  const lastRunBefore = () => {
    const id = workoutTemplateId();
    const last = id === null ? null : lastRunOf(id);
    return last !== null && last >= date ? null : last;
  };
  const swapOption = (ex: WorkoutExercise) =>
    ex.sets.some((s) => s.done)
      ? []
      : [{ label: 'Swap for a similar one…', onPress: () => offerSwap(ex, Math.max(0, ...ex.sets.map((s) => s.weight)), (sw) => applySwap(ex, sw)) }];

  const exerciseMenu = (ex: WorkoutExercise) => {
    tipDone('cardMenu');
    showMenu(ex.exerciseName, [
      { label: 'Add set', onPress: () => addSet(ex.id, true) },
      ...swapOption(ex),
      { label: 'Progress', onPress: () => navigation.navigate('Progress', { exerciseId: ex.exerciseId }) },
      ...restMenuOptions(ex),
      ...supersetMenuOptions(
        { id: ex.id, name: ex.exerciseName, supersetGroup: ex.supersetGroup },
        exercises.map((e) => ({ id: e.id, name: e.exerciseName, supersetGroup: e.supersetGroup })),
        tableSuperset('workout_exercises'),
      ),
      ...linkMenuOptions(ex.templateExerciseId, ex.exerciseName, ex.linkedWith),
      { label: 'Remove exercise', destructive: true, onPress: () => removeWorkoutExercise(ex.id, true) },
    ]);
  };

  /**
   * Acting on a faded exercise is an edit of today, so it locks the day in first: exactly what
   * dragging the plan around already does, and then runs against the real rows, which are what
   * get to ask whether the change should go back to the template.
   */
  const materialise = (): WorkoutExercise[] => {
    lockInSuggestion(date);
    const locked = getWorkout(date);
    return locked ? getWorkoutExercises(locked.id) : [];
  };

  const onPlanned = (templateExerciseId: number, action: (ex: WorkoutExercise) => void) => {
    const row = materialise().find((e) => e.templateExerciseId === templateExerciseId);
    if (row) action(row);
  };

  /** The same options as a logged exercise, before the day has been started. */
  const plannedMenu = (te: PlannedExercise) => {
    tipDone('cardMenu');
    showMenu(te.exerciseName, [
      { label: 'Add set', onPress: () => onPlanned(te.id, (ex) => addSet(ex.id, true)) },
      {
        label: 'Swap for a similar one…',
        onPress: () =>
          offerSwap(te, Math.max(0, ...te.planned.map((s) => s.weight)), (sw) => onPlanned(te.id, (ex) => applySwap(ex, sw))),
      },
      { label: 'Progress', onPress: () => navigation.navigate('Progress', { exerciseId: te.exerciseId }) },
      // The rest belongs to the template, not to today, so setting it doesn't lock the day in.
      ...restMenuOptions({ templateExerciseId: te.id, exerciseName: te.exerciseName }),
      ...supersetMenuOptions(
        { id: te.id, name: te.exerciseName, supersetGroup: te.supersetGroup },
        planned.map((p) => ({ id: p.id, name: p.exerciseName, supersetGroup: p.supersetGroup })),
        {
          link: (partnerId, id) => {
            const rows = materialise();
            const ex = rows.find((e) => e.templateExerciseId === id);
            const partner = rows.find((e) => e.templateExerciseId === partnerId);
            if (ex && partner) linkSuperset('workout_exercises', partner.id, ex.id);
          },
          unlink: (id) => onPlanned(id, (ex) => unlinkSuperset('workout_exercises', ex.id)),
        },
      ),
      // Linking is a change to the templates, not to today, so it needn't lock the day in. A slot
      // about to swap is a different exercise from the one its template still holds: not yet.
      ...(te.swap ? [] : linkMenuOptions(te.id, te.exerciseName, te.linkedWith)),
      { label: 'Remove exercise', destructive: true, onPress: () => onPlanned(te.id, (ex) => removeWorkoutExercise(ex.id, true)) },
    ]);
  };

  /** Being dragged is what the hold tip teaches, so a drag counts as having seen it. */
  const onDragChange = (on: boolean) => {
    if (on) tipDone('hold');
    setDragging(on);
  };

  /** One logged exercise. `drag` lifts its card: holding the name or any set does. */
  const loggedCard = (ex: WorkoutExercise, flush: boolean, drag: () => void) => {
    // The first-run tips point at the first exercise of the day and its first set; the play tip
    // at the first timed exercise, wherever it is.
    const first = ex.id === exercises[0]?.id;
    const firstTimed = ex.id === exercises.find((e) => e.measure === 'time')?.id;
    return (
      <ExerciseCard
        key={ex.id}
        title={ex.exerciseName}
        category={ex.category}
        note={joinNotes(restNote(ex.restSeconds), linkNote(ex.linkedWith))}
        allDone={ex.sets.length > 0 && ex.sets.every((s) => s.done)}
        onMenu={() => exerciseMenu(ex)}
        onLongPress={drag}
        flush={flush}
        tips={first ? { menu: 'cardMenu', hold: exercises.length > 1 ? 'hold' : undefined } : undefined}
      >
        {ex.sets.map((set, setIndex) => (
          <SetRow
            key={set.id}
            onLongPress={drag}
            index={set.position}
            weight={set.weight}
            reps={set.reps}
            done={set.done}
            targetWeight={set.targetWeight}
            targetReps={set.targetReps}
            measure={ex.measure}
            category={ex.category}
            onPlay={ex.measure === 'time' ? () => playSet(ex, set) : undefined}
            remaining={runningSetId === set.id ? timer.remaining : undefined}
            tips={
              setIndex === 0 && (first || firstTimed)
                ? { tick: first ? 'tick' : undefined, edit: first ? 'setEdit' : undefined, play: firstTimed ? 'setPlay' : undefined }
                : undefined
            }
            expanded={expandedSetId === set.id}
            onPress={() => {
              tipDone('setEdit');
              setExpandedSetId((cur) => (cur === set.id ? null : set.id));
            }}
            onToggleDone={() => tick(ex, set)}
            onChangeWeight={(weight) => updateSet(set.id, { weight })}
            onChangeReps={(reps) => updateSet(set.id, { reps })}
            onRemove={() => {
              setExpandedSetId(null);
              removeSet(set.id, true);
            }}
          />
        ))}
        {ex.sets.length === 0 ? (
          <Pressable onPress={() => addSet(ex.id, true)} style={styles.addSetRow}>
            <Text style={styles.addSetText}>+ Add set</Text>
          </Pressable>
        ) : null}
        {progressionDropdown(ex)}
      </ExerciseCard>
    );
  };

  /**
   * The exercise's overload rule, changeable from the day itself: it belongs to the template
   * row behind this exercise, so ad-hoc exercises (which have none) don't show it.
   */
  const progressionDropdown = (ex: WorkoutExercise) => {
    // Progression counts reps; a timed exercise moves on when a set beats its time instead.
    if (ex.templateExerciseId === null || ex.progression === null || ex.measure === 'time') return null;
    const open = openProgression === ex.id;
    const on = ex.progression !== 'none';
    const increment = ex.increment ?? 2.5;
    const everyRuns = ex.everyRuns ?? 1;
    const bodyweight = ex.sets.length > 0 && ex.sets.every((st) => st.weight === 0);
    return (
      <View>
        <Pressable
          onPress={() => setOpenProgression(open ? null : ex.id)}
          style={({ pressed }) => [styles.progressionRow, pressed && styles.progressionPressed]}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
        >
          <Ionicons name={on ? 'trending-up' : 'remove'} size={16} color={on ? colors.green : colors.textMuted} />
          <Text style={styles.progressionLabel} numberOfLines={1}>
            {describeRule(ex.progression, { increment, everyRuns, repMin: ex.repMin, repMax: ex.repMax }, bodyweight) ?? 'Progression off'}
          </Text>
          <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textMuted} />
        </Pressable>
        {open ? (
          <ProgressionPicker
            progression={ex.progression}
            increment={increment}
            everyRuns={everyRuns}
            repMin={ex.repMin}
            repMax={ex.repMax}
            bodyweight={bodyweight}
            linkedWith={ex.linkedWith}
            onChangeMode={(mode) => setProgression(ex.templateExerciseId!, mode)}
            onChangeRule={(rule) => setProgressionRule(ex.templateExerciseId!, rule)}
            onChangeRange={(repMin, repMax) => setRepRange(ex.templateExerciseId!, repMin, repMax)}
          />
        ) : null}
        {open ? <VarietyPicker every={ex.varietyEvery ?? 0} onChange={(n) => setExerciseVariety(ex.templateExerciseId!, n)} /> : null}
      </View>
    );
  };

  // The faded plan keeps its index into `planned` so lock-in knows which set was ticked.
  const plannedWithIndex = planned.map((te, exerciseIndex) => ({ ...te, exerciseIndex }));
  const plannedCard = (te: (typeof plannedWithIndex)[number], flush: boolean, drag: () => void) => {
    const first = te.exerciseIndex === 0;
    const firstTimed = te.id === planned.find((p) => p.measure === 'time')?.id;
    return (
      <ExerciseCard
        key={`t${te.id}`}
        tips={first ? { menu: 'cardMenu', hold: planned.length > 1 ? 'hold' : undefined } : undefined}
        title={te.exerciseName}
        category={te.category}
        badge={te.progressLabel}
        badgeTone={te.progressTone}
        note={joinNotes(te.swap ? `Replaces ${te.swap.from}` : null, restNote(te.restSeconds), te.swap ? null : linkNote(te.linkedWith))}
        faded={!flush}
        flush={flush}
        onMenu={() => plannedMenu(te)}
        onLongPress={drag}
      >
        {te.planned.map((set, setIndex) => (
          <SetRow
            key={set.templateSetId}
            onLongPress={drag}
            index={setIndex}
            weight={set.weight}
            reps={set.reps}
            done={false}
            measure={te.measure}
            category={te.category}
            onPlay={te.measure === 'time' ? () => playPlanned(te.id, setIndex) : undefined}
            tips={setIndex === 0 && (first || firstTimed) ? { tick: first ? 'tick' : undefined, play: firstTimed ? 'setPlay' : undefined } : undefined}
            onToggleDone={() => lockIn(te.exerciseIndex, setIndex)}
          />
        ))}
      </ExerciseCard>
    );
  };

  return (
    <View style={styles.screen}>
      <ScreenHeader
        left={<HeaderLeft onPlans={() => navigation.navigate('Templates')} plansLabel="templates" />}
        title={<DayTitle kind="workout" />}
        right={<TimerButton />}
      />
      <DateNav />

      <ScrollViewContainer contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        {workout?.templateName ? (
          <View style={styles.banner}>
            <Ionicons name="lock-closed" size={14} color={colors.textMuted} />
            <Text style={styles.bannerText}>
              <Text style={styles.bannerName}>{workout.templateName}</Text> locked in
            </Text>
          </View>
        ) : null}

        <DraggableCards
          onDragChange={onDragChange}
          onReorder={(ids) => setOrder('workout_exercises', ids)}
          cards={groupBySuperset(exercises).map((unit) => ({
            ids: unit.items.map((e) => e.id),
            render: (_dragging, drag) =>
              unit.items.length > 1 ? (
                <SupersetGroup sub={`${supersetRest} rest`}>{unit.items.map((ex) => loggedCard(ex, true, drag))}</SupersetGroup>
              ) : (
                loggedCard(unit.items[0], false, drag)
              ),
          }))}
        />

        {suggestion ? (
          <>
            <Pressable
              onPress={pickTemplate}
              disabled={templateCount < 2}
              accessibilityRole="button"
              accessibilityLabel="change today's workout"
              style={({ pressed }) => [styles.banner, pressed && styles.bannerPressed]}
            >
              <Ionicons name="arrow-forward-circle" size={16} color={colors.accent} />
              <Text style={styles.bannerText}>
                Up next: <Text style={styles.bannerName}>{suggestion.name}</Text> · tick any set to lock it in
              </Text>
              {templateCount > 1 ? <Ionicons name="swap-horizontal" size={18} color={colors.accent} /> : null}
            </Pressable>
            {planned.length === 0 ? (
              <EmptyState icon="list-outline" title={`"${suggestion.name}" has no exercises`} hint="Add some from the templates screen." />
            ) : null}
            <DraggableCards
              onDragChange={onDragChange}
              // Rearranging the suggestion is an edit of today: it becomes the workout, then moves.
              onReorder={(templateExerciseIds) => {
                lockInSuggestion(date);
                const rows = getWorkout(date);
                const byTemplateRow = rows ? getWorkoutExercises(rows.id) : [];
                const ids = templateExerciseIds
                  .map((teId) => byTemplateRow.find((e) => e.templateExerciseId === teId)?.id)
                  .filter((id): id is number => id !== undefined);
                if (ids.length === byTemplateRow.length) setOrder('workout_exercises', ids);
              }}
              cards={groupBySuperset(plannedWithIndex).map((unit) => ({
                ids: unit.items.map((te) => te.id),
                render: (_dragging, drag) =>
                  unit.items.length > 1 ? (
                    <SupersetGroup sub={`${supersetRest} rest`} faded>
                      {unit.items.map((te) => plannedCard(te, true, drag))}
                    </SupersetGroup>
                  ) : (
                    plannedCard(unit.items[0], false, drag)
                  ),
              }))}
            />
          </>
        ) : null}

        {exercises.length === 0 && !suggestion ? (
          templateCount === 0 && isToday ? (
            <EmptyState
              icon="list-outline"
              title="No templates yet"
              hint="Have one built from a few questions, or tap the list icon (top left) to write your own."
              action={{ label: 'Build me a plan', onPress: () => navigation.navigate('Onboarding', { only: 'workout' }) }}
            />
          ) : (
            <EmptyState icon="bed-outline" title="Nothing logged" hint="Rest day, or add an exercise below." />
          )
        ) : null}

        <AddRow label="Add exercise" onAdd={() => navigation.navigate('ExercisePicker', { target: { kind: 'day', date } })} />
        {exercises.length > 1 || planned.length > 1 ? (
          <DragHint dragging={dragging} style={styles.hint} hint="Hold an exercise to drag it into place." />
        ) : null}

        {canFinish ? (
          <View style={styles.finish}>
            <PrimaryButton
              label={finished ? 'Finished · update templates' : 'Finish workout'}
              icon={finished ? 'checkmark-circle' : 'flag'}
              variant={finished ? 'secondary' : 'primary'}
              onPress={finish}
            />
            <Text style={styles.hint}>
              {finished
                ? 'Changed something since? Tap again and the templates are worked out afresh.'
                : 'Moves each exercise on now, so the templates already show your next numbers.'}
            </Text>
          </View>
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
  bannerPressed: { backgroundColor: colors.cardHeader },
  bannerText: { flex: 1, color: colors.textMuted, fontSize: 14 },
  bannerName: { color: colors.text, fontWeight: '700' },
  hint: { color: colors.textMuted, fontSize: 13, textAlign: 'center', paddingHorizontal: spacing.md },
  finish: { gap: spacing.sm, marginTop: spacing.md },
  progressionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  progressionPressed: { backgroundColor: colors.cardHeader },
  progressionLabel: { flex: 1, color: colors.textMuted, fontSize: 13 },
  addSetRow: { paddingVertical: spacing.md, alignItems: 'center' },
  addSetText: { color: colors.accent, fontSize: 16, fontWeight: '600' },
});
