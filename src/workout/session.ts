import { getFinalSetRestOn, getFinalSetRestSeconds, getRestSeconds, getSupersetRestSeconds } from '../db/repo/settings';
import { getTemplateExerciseRest } from '../db/repo/templates';
import { getWorkout, getWorkoutExercises, lockInTemplate, toggleSetDone, updateSet } from '../db/repo/workouts';
import { restKindFor, restSecondsFor, type RestKind } from '../domain/ordering';
import type { PlannedExercise } from '../domain/progression';
import { startTimer, stopRestTimer, timerStartedAt } from '../timer/store';

/**
 * Ticking sets, and the rest that follows, wherever the tick came from: the day's screen, a timed
 * set's clock running out, or the watch. Everything is read fresh from the database, since the
 * last two outlive the render they started in.
 *
 * `at` is when it happened. A tick from the watch can arrive late (the phone was asleep in a bag),
 * and its rest has been running since then, not since now.
 */

/** A watch's clock may be a little ahead of the phone's; more than this is a clock set wrong. */
const AHEAD_MS = 5000;

/** The three rests an exercise's sets can be followed by, in seconds; 0 for none. The watch gets the same three. */
export function restsOf(exerciseRest: number | null): Record<RestKind, number> {
  const defaults = { rest: getRestSeconds(), superset: getSupersetRestSeconds(), final: getFinalSetRestOn() ? getFinalSetRestSeconds() : 0 };
  return {
    rest: restSecondsFor('rest', exerciseRest, defaults),
    superset: restSecondsFor('superset', exerciseRest, defaults),
    final: restSecondsFor('final', exerciseRest, defaults),
  };
}

/**
 * The last set of an exercise is followed by the walk to the next one; a superset by its partner.
 * `templateExerciseId` is the template row behind the exercise just ticked: its rest in that
 * workout, if it has one, sets the length (`restSecondsFor`). Read fresh, so a change made
 * mid-workout counts from the next set. Ad-hoc exercises (no row) use the timer's defaults.
 */
function startRest(kind: RestKind, templateExerciseId: number | null, at: number) {
  // Something newer is already counting.
  if (timerStartedAt() > at) return;
  const seconds = restsOf(templateExerciseId === null ? null : getTemplateExerciseRest(templateExerciseId))[kind];
  const now = Date.now();
  // No rest between exercises, or heard of too late and this one is over: so is any that was
  // running before it.
  if (seconds <= 0 || now - at >= seconds * 1000) return stopRestTimer();
  const startedAt = at > now + AHEAD_MS ? now : at;
  if (kind === 'final') startTimer(seconds, { label: 'Rest', title: 'Next exercise', tag: 'final', startedAt });
  else if (kind === 'superset') startTimer(seconds, { label: 'Superset rest', title: 'Superset rest over', tag: 'superset', startedAt });
  else startTimer(seconds, { startedAt });
}

/** Tick a set and start its rest. `seconds`: a timed set that ended early, at this many. */
export function tickSet(date: string, setId: number, { at = Date.now(), seconds = null }: { at?: number; seconds?: number | null } = {}) {
  const workout = getWorkout(date);
  if (!workout) return;
  const rows = getWorkoutExercises(workout.id);
  const ex = rows.find((e) => e.sets.some((s) => s.id === setId));
  if (!ex || ex.sets.find((s) => s.id === setId)?.done !== false) return;
  if (seconds !== null) updateSet(setId, { reps: seconds });
  toggleSetDone(setId, at);
  // The rule looks at the day as it stands after this tick.
  const after = rows.map((e) => (e.id === ex.id ? { ...e, sets: e.sets.map((s) => (s.id === setId ? { ...s, done: true } : s)) } : e));
  startRest(restKindFor(after, ex.id), ex.templateExerciseId, at);
}

/** Take a tick back, and the rest it started with it. */
export function untickSet(date: string, setId: number, at = Date.now()) {
  const workout = getWorkout(date);
  const set = workout && getWorkoutExercises(workout.id).flatMap((e) => e.sets).find((s) => s.id === setId);
  if (!set?.done) return;
  toggleSetDone(setId);
  if (timerStartedAt() <= at) stopRestTimer();
}

/** Tick a set of the faded plan: the day is locked in with it. */
export function tickPlanned(date: string, templateId: number, planned: PlannedExercise[], exerciseIndex: number, setIndex: number) {
  lockInTemplate(date, templateId, planned, { exerciseIndex, setIndex });
  const after = planned.map((te, i) => ({
    id: te.id,
    supersetGroup: te.supersetGroup,
    sets: te.planned.map((_, j) => ({ done: i === exerciseIndex && j === setIndex })),
  }));
  startRest(restKindFor(after, planned[exerciseIndex].id), planned[exerciseIndex].id, Date.now());
}
