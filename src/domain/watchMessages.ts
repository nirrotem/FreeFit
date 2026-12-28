/**
 * What the phone and the FreeFit app on a Garmin watch say to each other. Pure, unit-tested.
 *
 * Phone to watch, two messages, each a whole state rather than a change, so a lost or repeated one
 * does no harm:
 * - the timer (`watchTimer`), sent once as it starts, with the moment it started. The watch works
 *   out where in it "now" is and counts by itself: nothing is sent every second, and a message
 *   that arrives late still shows the right time;
 * - the day's workout (`watchPlan`), sent whenever it changes.
 *
 * Watch to phone (`readWatchMessage`): hello when its app opens, and the sets ticked on it. The
 * watch acts on a tick at once (marks the set, starts the rest) and keeps telling the phone until
 * the plan's `ack` says it got through, so a phone that is asleep in a bag catches up later.
 *
 * Kept small (it goes over Bluetooth Low Energy) and to whole numbers, short strings and arrays,
 * which is what the watch reads. `watch/source/TimerModel.mc` and `WorkoutModel.mc` are the other
 * end: change them together.
 */

/** The timer's format. Watch apps from before the workout was sent read this one too. */
export const WATCH_PROTOCOL = 1;
/** The workout's format, and the lowest version a watch app has to announce to be sent one. */
export const WATCH_PLAN_PROTOCOL = 2;

/** Longer labels don't fit a round watch face in a readable size. */
const MAX_LABEL = 28;
/** An exercise's name gets two lines. */
const MAX_NAME = 40;

const KINDS = { single: 0, work: 1, rest: 2 } as const;

export type WatchSegment = { label: string; seconds: number; kind?: keyof typeof KINDS; silentEnd?: boolean };

export type WatchTimer = {
  v: number;
  /** Start: whole seconds since 1970, and the milliseconds on top (together they overflow the watch's 32 bits). */
  at: number;
  ms: number;
  /** What the whole sequence is ("Bear Crawl"), or ''. */
  name: string;
  /** What the watch says once it is over ("Next exercise"). */
  done: string;
  /** [seconds, kind, buzz when it ends, label] in order. */
  steps: [number, number, number, string][];
  /** Present on a rest between sets: the watch shows the next set under it. */
  rest?: 1;
  /** Present on a timed set's own clock: the set (`watchSetId`), which the watch ticks when it runs out. */
  set?: number;
};

function short(text: string, max = MAX_LABEL) {
  const chars = [...text.trim()];
  return chars.length > max ? `${chars.slice(0, max - 1).join('').trimEnd()}…` : chars.join('');
}

export type TimerInfo = { startedAt: number; name?: string | null; done?: string; rest?: boolean; set?: number };

export function watchTimer(segments: WatchSegment[], { startedAt, name, done, rest, set }: TimerInfo): WatchTimer {
  return {
    v: WATCH_PROTOCOL,
    at: Math.floor(startedAt / 1000),
    ms: Math.floor(startedAt % 1000),
    name: short(name ?? ''),
    done: short(done ?? 'Time is up'),
    steps: segments
      // The watch counts in whole seconds, and a step of none would only buzz.
      .map((s): WatchTimer['steps'][number] => [Math.round(s.seconds), KINDS[s.kind ?? 'single'], s.silentEnd ? 0 : 1, short(s.label)])
      .filter(([seconds]) => seconds > 0),
    ...(rest ? { rest: 1 as const } : {}),
    ...(set !== undefined ? { set } : {}),
  };
}

/** The timer was stopped at `now`: news that must not end a rest the watch started after that. */
export function watchStop(now: number) {
  return { v: WATCH_PROTOCOL, stop: 1, at: Math.floor(now / 1000) };
}

/* ------------------------------------------------------------------ the workout */

export type WatchExercise = {
  name: string;
  supersetGroup: number | null;
  timed: boolean;
  /** Done as a 1RM / max test today: its attempts aren't run against a clock. */
  test?: string | null;
  /** Seconds of rest after a set, after a set inside a superset, and after the last one. */
  rests: { rest: number; superset: number; final: number };
  sets: { id: number; templateSetId: number | null; weight: number; reps: number; done: boolean }[];
};

export type WatchPlan = {
  v: number;
  /** The day it is for, as a number: 20261228. */
  day: number;
  /** The last action from the watch that is counted in. */
  ack: number;
  /** Index of the exercise ticked last, -1 before the first tick. */
  last: number;
  /** [name, superset group or 0, rest, superset rest, final rest, sets: [id, done, text, seconds if timed]] */
  ex: [string, number, number, number, number, [number, number, string, number][]][];
};

/**
 * How the watch names a set. The template's set where there is one (as a negative number): unlike
 * the day's own row it exists before the day is locked in, so the first tick doesn't rename every
 * set under the watch's hands.
 */
export const watchSetId = (set: { id: number; templateSetId: number | null }) => (set.templateSetId === null ? set.id : -set.templateSetId);

const clock = (seconds: number) => {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** "82.5 kg × 8", "12 reps" for bodyweight, "0:45" for a timed set. */
export function describeSet({ weight, reps }: { weight: number; reps: number }, timed: boolean): string {
  if (timed) return clock(reps);
  if (weight > 0) return `${Math.round(weight * 100) / 100} kg × ${reps}`;
  return `${reps} rep${reps === 1 ? '' : 's'}`;
}

export const watchDay = (date: string) => Number(date.replaceAll('-', ''));
const dateOf = (day: number) => String(day).replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3');

export function watchPlan(exercises: WatchExercise[], { date, ack, last }: { date: string; ack: number; last: number }): WatchPlan {
  return {
    v: WATCH_PLAN_PROTOCOL,
    day: watchDay(date),
    ack,
    last,
    ex: exercises.map((e) => [
      short(e.test ? `${e.test}: ${e.name}` : e.name, MAX_NAME),
      e.supersetGroup ?? 0,
      Math.round(e.rests.rest),
      Math.round(e.rests.superset),
      Math.round(e.rests.final),
      e.sets.map((s) => [watchSetId(s), s.done ? 1 : 0, describeSet(s, e.timed), e.timed && !e.test ? Math.round(s.reps) : 0]),
    ]),
  };
}

/* ------------------------------------------------------------------ from the watch */

export type WatchAction = {
  /** Grows with every action; the plan's `ack` answers with it. */
  id: number;
  kind: 'tick' | 'untick';
  /** See `watchSetId`. */
  setId: number;
  /** When it was pressed, in ms since 1970. */
  at: number;
  /** A timed set stopped early: the seconds done. Null = as planned. */
  seconds: number | null;
  date: string;
};

/** `{ v, hello?, do?: [[id, 1 tick / 0 untick, set, at, seconds or 0, day], …] }`; anything malformed is left out. */
export function readWatchMessage(message: unknown): WatchAction[] {
  const list = (message as { do?: unknown } | null)?.do;
  if (!Array.isArray(list)) return [];
  return list
    .filter((a): a is number[] => Array.isArray(a) && a.length >= 6 && a.every((n) => Number.isInteger(n)))
    .map(([id, op, setId, at, seconds, day]) => ({
      id,
      kind: op === 1 ? ('tick' as const) : ('untick' as const),
      setId,
      at: at * 1000,
      seconds: seconds > 0 ? seconds : null,
      date: dateOf(day),
    }))
    .sort((a, b) => a.id - b.id);
}
