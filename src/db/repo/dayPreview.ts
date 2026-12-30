import { db } from '..';
import { formatDuration } from '../../domain/dates';
import { describeBlock } from '../../domain/hiit';
import type { Measure } from '../../domain/measure';
import { formatClock, formatKm, labelOf, rateOf, SPORTS, type ActivitySport } from '../../domain/run';
import { runsOn, yogaOn } from './runs';
import type { CalendarMark } from '../../navigation/types';
import { getHiitItems, getHiitSession } from './hiit';
import { getStretchItems, getStretchSession } from './stretches';
import { getWorkout, getWorkoutExercises } from './workouts';

export type PreviewLine = { key: string; label: string; sub: string; done: boolean };
/** What one tab logged on a day, condensed for the calendar's preview panel. */
export type DayPreview = { title: string; lines: PreviewLine[]; doneCount: number };

const kg = (n: number) => `${Math.round(n * 100) / 100}`;

/**
 * "60 kg × 10, 10, 8" when every set shares a weight, else "60×10, 62.5×8"; bodyweight shows reps
 * only, and a timed exercise its times ("20:00", "0:30, 0:45").
 */
function describeSets(sets: { weight: number; reps: number }[], measure: Measure = 'reps'): string {
  if (sets.length === 0) return 'no sets';
  if (measure === 'time') return sets.map((s) => formatDuration(s.reps)).join(', ');
  const weights = new Set(sets.map((s) => s.weight));
  if (weights.size === 1) {
    const w = sets[0].weight;
    const reps = sets.map((s) => s.reps).join(', ');
    return w === 0 ? `${reps} reps` : `${kg(w)} kg × ${reps}`;
  }
  return sets.map((s) => `${kg(s.weight)}×${s.reps}`).join(', ');
}

export function getDayPreview(kind: CalendarMark, date: string): DayPreview | null {
  if (kind === 'workout') {
    const workout = getWorkout(date);
    if (!workout) return null;
    const exercises = getWorkoutExercises(workout.id);
    if (exercises.length === 0) return null;
    const lines = exercises.map((e) => ({
      key: `w${e.id}`,
      label: e.exerciseName,
      sub: describeSets(e.sets, e.measure),
      done: e.sets.length > 0 && e.sets.every((s) => s.done),
    }));
    return { title: workout.templateName ?? 'Ad-hoc workout', lines, doneCount: lines.filter((l) => l.done).length };
  }
  if (kind === 'stretch') {
    const session = getStretchSession(date);
    if (!session) return null;
    const items = getStretchItems(session.id);
    if (items.length === 0) return null;
    const lines = items.map((i) => ({ key: `s${i.id}`, label: i.name, sub: `${formatDuration(i.seconds)}${i.twoSided ? ' · L/R' : ''}`, done: i.done }));
    return { title: session.templateName ?? 'Ad-hoc stretches', lines, doneCount: lines.filter((l) => l.done).length };
  }
  if (kind === 'yoga') {
    const sessions = yogaOn(date);
    if (sessions.length === 0) return null;
    const lines = sessions.map((r) => ({
      key: `y${r.id}`,
      label: r.name ?? SPORTS.yoga.label,
      sub: [formatClock(r.activeS * 1000), r.avgHr ? `♥ ${r.avgHr}` : null].filter(Boolean).join(' · '),
      done: true,
    }));
    return { title: SPORTS.yoga.label, lines, doneCount: lines.length };
  }
  // Cardio: the day's runs and rides first, then its routine's blocks.
  const recorded = runsOn(date);
  const runs = recorded.map((r) => {
    const rate = rateOf(r.sport, r.distanceM, r.activeS * 1000);
    const far = r.distanceM >= 10;
    return {
      key: `r${r.id}`,
      label: labelOf(r.sport, r.activityType),
      sub: [far ? `${formatKm(r.distanceM)} km` : null, formatClock(r.activeS * 1000), far ? `${rate.value} ${rate.unit}` : null, r.avgHr ? `♥ ${r.avgHr}` : null]
        .filter(Boolean)
        .join(' · '),
      done: true,
    };
  });
  const session = getHiitSession(date);
  const blocks = session ? getHiitItems(session.id) : [];
  const lines = [...runs, ...blocks.map((b) => ({ key: `h${b.id}`, label: b.name, sub: describeBlock(b), done: b.done }))];
  if (lines.length === 0) return null;
  const routine = blocks.length > 0 ? (session?.templateName ?? 'Ad-hoc cardio') : null;
  // "Run", "2 rides", "Run + ride".
  const ran = (Object.keys(SPORTS) as ActivitySport[])
    .map((sport) => {
      const n = recorded.filter((r) => r.sport === sport).length;
      return n === 0 ? null : n === 1 ? SPORTS[sport].label : `${n} ${SPORTS[sport].plural}`;
    })
    .filter(Boolean)
    .map((x, i) => (i === 0 ? x : x!.toLowerCase()))
    .join(' + ');
  const title = routine && runs.length > 0 ? `${routine} + ${ran.toLowerCase()}` : (routine ?? ran);
  return { title, lines, doneCount: lines.filter((l) => l.done).length };
}

/**
 * When anything was last ticked or locked in on a day, across all three tabs, in ms since the
 * epoch (null for an untouched day). Stretch and HIIT items carry no tick time, so their
 * session's lock-in stands in for them.
 */
export function lastActivityOn(date: string): number | null {
  const row = db.getFirstSync<{ at: string | null }>(
    `SELECT MAX(at) AS at FROM (
       SELECT s.done_at AS at FROM sets s
         JOIN workout_exercises we ON we.id = s.workout_exercise_id
         JOIN workouts w ON w.id = we.workout_id
        WHERE w.date = ?
       UNION ALL SELECT locked_at FROM workouts WHERE date = ?
       UNION ALL SELECT locked_at FROM stretch_sessions WHERE date = ?
       UNION ALL SELECT locked_at FROM hiit_sessions WHERE date = ?
     )`,
    date,
    date,
    date,
    date,
  );
  return row?.at ? Date.parse(row.at) : null;
}
