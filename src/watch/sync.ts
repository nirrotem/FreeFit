import { AppState } from 'react-native';
import { onWrite } from '../db/live';
import { getGarminAck, setGarminAck } from '../db/repo/settings';
import { getWorkout, getWorkoutExercises, lastTickedExercise } from '../db/repo/workouts';
import { suggestedTemplateForDate } from '../domain/cycle';
import { todayKey } from '../domain/dates';
import { testName } from '../domain/exerciseTest';
import { lockInSuggestion } from '../domain/lockIn';
import { planTemplate } from '../domain/progression';
import { readWatchMessage, WATCH_PLAN_PROTOCOL, watchPlan, watchSetId, type WatchAction, type WatchExercise, type WatchPlan } from '../domain/watchMessages';
import { restsOf, tickSet, untickSet } from '../workout/session';
import { askWatch, garminStatus, garminSupported, onGarminStatus, onWatchMessage, sendPlan, startGarmin } from './garmin';

/**
 * Today's workout on the Garmin watch, and the sets ticked there counted in here.
 *
 * The watch is told the whole workout whenever something in it changes. A set ticked on the watch
 * is ticked here exactly as if it had been tapped; that changes the workout, so the watch hears
 * back, with the number of its last action that got through.
 */

/** Today as the day's screen shows it: what is logged, then the faded plan if no template is locked in. */
function todaysPlan(): WatchPlan {
  const date = todayKey();
  const workout = getWorkout(date);
  const rows = workout ? getWorkoutExercises(workout.id) : [];
  const suggestion = workout?.templateId ? null : suggestedTemplateForDate(date);
  const logged = rows.map(
    (e): WatchExercise => ({
      name: e.exerciseName,
      supersetGroup: e.supersetGroup,
      timed: e.measure === 'time',
      test: e.testKind ? testName(e.testKind, e.measure) : null,
      rests: restsOf(e.restSeconds),
      sets: e.sets,
    }),
  );
  // Locking in moves the plan's superset groups past the day's own (see `lockInTemplate`).
  const groupBase = Math.max(0, ...rows.map((e) => e.supersetGroup ?? 0));
  const planned = (suggestion ? planTemplate(suggestion.id, date) : []).map(
    (e): WatchExercise => ({
      name: e.exerciseName,
      supersetGroup: e.supersetGroup === null ? null : e.supersetGroup + groupBase,
      timed: e.measure === 'time',
      rests: restsOf(e.restSeconds),
      sets: e.planned.map((s) => ({ id: 0, templateSetId: s.templateSetId, weight: s.weight, reps: s.reps, done: false })),
    }),
  );
  const last = workout ? lastTickedExercise(workout.id) : null;
  return watchPlan([...logged, ...planned], { date, ack: getGarminAck(), last: rows.findIndex((e) => e.id === last) });
}

/** What the watch was last sent. */
let sent = '';

function push() {
  // A watch app from before the workout was sent would take it for a broken timer.
  if (garminStatus().appVersion < WATCH_PLAN_PROTOCOL) {
    sent = '';
    return;
  }
  const plan = todaysPlan();
  const text = JSON.stringify(plan);
  if (text === sent) return;
  sent = text;
  sendPlan(plan);
}

/** One action writes to the database several times; the watch only needs to hear how it ended. */
let queued = false;
function pushSoon() {
  if (queued) return;
  queued = true;
  // Not a timer: those stand still on Android while the phone's screen is off.
  void Promise.resolve().then(() => {
    queued = false;
    push();
  });
}

function findSet(date: string, watchId: number) {
  const workout = getWorkout(date);
  return workout ? getWorkoutExercises(workout.id).flatMap((e) => e.sets).find((s) => watchSetId(s) === watchId) : undefined;
}

function apply({ kind, setId, at, seconds, date }: WatchAction) {
  const set = findSet(date, setId);
  if (set) return kind === 'tick' ? tickSet(date, set.id, { at, seconds }) : untickSet(date, set.id, at);
  // Not there yet: the first tick of the day, on the faded plan. The day is locked in first, then
  // the real set is ticked.
  if (kind !== 'tick' || date !== todayKey() || getWorkout(date)?.templateId) return;
  const suggestion = suggestedTemplateForDate(date);
  if (!suggestion || !planTemplate(suggestion.id, date).some((e) => e.planned.some((s) => -s.templateSetId === setId))) return;
  lockInSuggestion(date);
  const real = findSet(date, setId);
  if (real) tickSet(date, real.id, { at, seconds });
}

function received(message: unknown) {
  for (const action of readWatchMessage(message)) {
    // The watch repeats an action until it hears back, so most arrive more than once.
    if (action.id <= getGarminAck()) continue;
    try {
      apply(action);
    } finally {
      setGarminAck(action.id);
    }
  }
  pushSoon();
}

/** On launch: connect, and keep the watch and today's workout in step from then on. */
export function startWatchSync() {
  if (!garminSupported) return;
  onWatchMessage(received);
  let version = 0;
  onGarminStatus(() => {
    if (garminStatus().appVersion === version) return;
    version = garminStatus().appVersion;
    pushSoon();
  });
  onWrite(pushSoon);
  AppState.addEventListener('change', (state) => {
    if (state !== 'active') return;
    // Ticks made on the watch while this app was asleep, and a new day if midnight has passed.
    askWatch();
    pushSoon();
  });
  startGarmin();
}
