import { db } from '..';
import { notify } from '../live';
import type { Category } from '../../domain/categories';
import { measureFor, type Measure } from '../../domain/measure';

export type Exercise = {
  id: number;
  name: string;
  category: Category;
  /** Counted in reps, or timed (its sets then hold seconds where reps would go). */
  measure: Measure;
  /** Its own rest between sets, in seconds; null = the rest timer's default. */
  restSeconds: number | null;
};

export type ExerciseSummary = Exercise & {
  workoutCount: number;
  lastDate: string | null;
};

export function listExercises(): ExerciseSummary[] {
  return db.getAllSync<ExerciseSummary>(
    `SELECT e.id, e.name, e.category, e.measure, e.rest_seconds AS restSeconds,
            COUNT(DISTINCT w.id) AS workoutCount,
            MAX(w.date) AS lastDate
       FROM exercises e
       LEFT JOIN workout_exercises we ON we.exercise_id = e.id
       LEFT JOIN workouts w ON w.id = we.workout_id
      GROUP BY e.id
      ORDER BY e.name COLLATE NOCASE`,
  );
}

export function getExercise(id: number): Exercise | null {
  return db.getFirstSync<Exercise>('SELECT id, name, category, measure, rest_seconds AS restSeconds FROM exercises WHERE id = ?', id);
}

/** Shortest rest an exercise can be given, matching the timer settings. */
const MIN_REST = 5;
const cleanRest = (seconds: number | null) => (seconds === null || !(seconds > 0) ? null : Math.max(MIN_REST, Math.round(seconds)));

export function createExercise(
  name: string,
  category: Category,
  measure: Measure = measureFor(name, category),
  restSeconds: number | null = null,
): number {
  const res = db.runSync(
    'INSERT INTO exercises (name, category, measure, rest_seconds) VALUES (?, ?, ?, ?)',
    name.trim(),
    category,
    measure,
    cleanRest(restSeconds),
  );
  notify();
  return Number(res.lastInsertRowId);
}

export function updateExercise(id: number, name: string, category: Category, measure?: Measure, restSeconds?: number | null) {
  db.withTransactionSync(() => {
    db.runSync('UPDATE exercises SET name = ?, category = ? WHERE id = ?', name.trim(), category, id);
    if (measure) {
      db.runSync('UPDATE exercises SET measure = ? WHERE id = ?', measure, id);
      // Rep-based progression would add a second at a time to a timed exercise: switch it off.
      if (measure === 'time') db.runSync("UPDATE template_exercises SET progression = 'none' WHERE exercise_id = ?", id);
    }
    if (restSeconds !== undefined) db.runSync('UPDATE exercises SET rest_seconds = ? WHERE id = ?', cleanRest(restSeconds), id);
  });
  notify();
}

/**
 * The exercise's own rest between sets (null = back to the timer's default). It belongs to the
 * movement, not to one template, so it applies on every day and in every template it appears in.
 */
export function setExerciseRest(id: number, seconds: number | null) {
  db.runSync('UPDATE exercises SET rest_seconds = ? WHERE id = ?', cleanRest(seconds), id);
  notify();
}

/** Read fresh at tick time: a rest changed mid-workout applies to the very next set. */
export function getExerciseRest(id: number): number | null {
  return db.getFirstSync<{ rest: number | null }>('SELECT rest_seconds AS rest FROM exercises WHERE id = ?', id)?.rest ?? null;
}

export function deleteExercise(id: number) {
  db.runSync('DELETE FROM exercises WHERE id = ?', id);
  notify();
}
