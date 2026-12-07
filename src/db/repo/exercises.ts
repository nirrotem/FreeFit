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
};

export type ExerciseSummary = Exercise & {
  workoutCount: number;
  lastDate: string | null;
};

export function listExercises(): ExerciseSummary[] {
  return db.getAllSync<ExerciseSummary>(
    `SELECT e.id, e.name, e.category, e.measure,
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
  return db.getFirstSync<Exercise>('SELECT id, name, category, measure FROM exercises WHERE id = ?', id);
}

export function createExercise(name: string, category: Category, measure: Measure = measureFor(name, category)): number {
  const res = db.runSync('INSERT INTO exercises (name, category, measure) VALUES (?, ?, ?)', name.trim(), category, measure);
  notify();
  return Number(res.lastInsertRowId);
}

export function updateExercise(id: number, name: string, category: Category, measure?: Measure) {
  db.withTransactionSync(() => {
    db.runSync('UPDATE exercises SET name = ?, category = ? WHERE id = ?', name.trim(), category, id);
    if (measure) {
      db.runSync('UPDATE exercises SET measure = ? WHERE id = ?', measure, id);
      // Rep-based progression would add a second at a time to a timed exercise: switch it off.
      if (measure === 'time') db.runSync("UPDATE template_exercises SET progression = 'none' WHERE exercise_id = ?", id);
    }
  });
  notify();
}

export function deleteExercise(id: number) {
  db.runSync('DELETE FROM exercises WHERE id = ?', id);
  notify();
}
