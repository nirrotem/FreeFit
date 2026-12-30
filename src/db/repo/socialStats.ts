import { db } from '..';
import { addDays, todayKey } from '../../domain/dates';
import { weekStart } from '../../domain/socialWeek';
import { estimateOneRepMax } from '../../domain/progressStats';

/**
 * The numbers a person shares with friends: this week at a glance, their streak, and their best
 * lifts. Nothing else of their training leaves the phone.
 */
export type SharedStats = {
  v: 1;
  week: { start: string; strength: number; stretch: number; cardio: number; runKm: number; rideKm?: number; volumeKg: number };
  streak: number;
  totals: { workouts: number; runKm: number; rideKm?: number };
  best: { name: string; kg: number }[];
};

const one = (sql: string, ...params: (string | number)[]) => db.getFirstSync<{ n: number | null }>(sql, ...params)?.n ?? 0;

/** Days with anything done on them: a ticked set, a finished stretch or block, a run, or yoga from the watch. */
function activeDays(from: string): Set<string> {
  const rows = db.getAllSync<{ date: string }>(
    `SELECT DISTINCT w.date FROM workouts w JOIN workout_exercises we ON we.workout_id = w.id JOIN sets s ON s.workout_exercise_id = we.id
      WHERE s.done = 1 AND w.date >= ?1
     UNION SELECT DISTINCT ss.date FROM stretch_sessions ss JOIN stretch_items si ON si.session_id = ss.id WHERE si.done = 1 AND ss.date >= ?1
     UNION SELECT DISTINCT hs.date FROM hiit_sessions hs JOIN hiit_items hi ON hi.session_id = hs.id WHERE hi.done = 1 AND hs.date >= ?1
     UNION SELECT DISTINCT date FROM runs WHERE date >= ?1`,
    from,
  );
  return new Set(rows.map((r) => r.date));
}

/** Consecutive active days up to today; a streak still counts today before anything is done. */
export function streakDays(today = todayKey()): number {
  const days = activeDays(addDays(today, -400));
  let day = days.has(today) ? today : addDays(today, -1);
  let n = 0;
  while (days.has(day)) {
    n++;
    day = addDays(day, -1);
  }
  return n;
}

export function sharedStats(today = todayKey()): SharedStats {
  const start = weekStart(today);
  const strength = one(
    `SELECT COUNT(DISTINCT w.date) AS n FROM workouts w JOIN workout_exercises we ON we.workout_id = w.id JOIN sets s ON s.workout_exercise_id = we.id
      WHERE s.done = 1 AND w.date >= ?`,
    start,
  );
  // Yoga from the watch counts as stretching, the tab it shows on.
  const stretch = db.getAllSync<{ date: string }>(
    `SELECT DISTINCT ss.date FROM stretch_sessions ss JOIN stretch_items si ON si.session_id = ss.id WHERE si.done = 1 AND ss.date >= ?1
     UNION SELECT DISTINCT date FROM runs WHERE sport = 'yoga' AND date >= ?1`,
    start,
  ).length;
  const cardioDays = db.getAllSync<{ date: string }>(
    `SELECT DISTINCT hs.date FROM hiit_sessions hs JOIN hiit_items hi ON hi.session_id = hs.id WHERE hi.done = 1 AND hs.date >= ?1
     UNION SELECT DISTINCT date FROM runs WHERE sport <> 'yoga' AND date >= ?1`,
    start,
  ).length;
  const runM = one("SELECT SUM(distance_m) AS n FROM runs WHERE sport = 'run' AND date >= ?", start);
  const rideM = one("SELECT SUM(distance_m) AS n FROM runs WHERE sport = 'ride' AND date >= ?", start);
  const volume = one(
    `SELECT SUM(s.weight * s.reps) AS n FROM sets s JOIN workout_exercises we ON we.id = s.workout_exercise_id JOIN exercises e ON e.id = we.exercise_id
       JOIN workouts w ON w.id = we.workout_id
      WHERE s.done = 1 AND e.measure = 'reps' AND w.date >= ?`,
    start,
  );
  const totalWorkouts = one(
    'SELECT COUNT(DISTINCT w.date) AS n FROM workouts w JOIN workout_exercises we ON we.workout_id = w.id JOIN sets s ON s.workout_exercise_id = we.id WHERE s.done = 1',
  );
  const totalRunM = one("SELECT SUM(distance_m) AS n FROM runs WHERE sport = 'run'");
  const totalRideM = one("SELECT SUM(distance_m) AS n FROM runs WHERE sport = 'ride'");

  // Best estimated one-rep max per exercise, top three.
  const heavy = db.getAllSync<{ name: string; weight: number; reps: number }>(
    `SELECT e.name, s.weight, s.reps FROM sets s JOIN workout_exercises we ON we.id = s.workout_exercise_id JOIN exercises e ON e.id = we.exercise_id
      WHERE s.done = 1 AND s.weight > 0 AND e.measure = 'reps'`,
  );
  const bestBy = new Map<string, number>();
  for (const r of heavy) {
    const kg = estimateOneRepMax(r.weight, r.reps);
    if (kg > (bestBy.get(r.name) ?? 0)) bestBy.set(r.name, kg);
  }
  const best = [...bestBy.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([name, kg]) => ({ name, kg: Math.round(kg * 10) / 10 }));

  const round1 = (n: number) => Math.round(n * 10) / 10;
  return {
    v: 1,
    week: { start, strength, stretch, cardio: cardioDays, runKm: round1(runM / 1000), rideKm: round1(rideM / 1000), volumeKg: Math.round(volume) },
    streak: streakDays(today),
    totals: { workouts: totalWorkouts, runKm: round1(totalRunM / 1000), rideKm: round1(totalRideM / 1000) },
    best,
  };
}
