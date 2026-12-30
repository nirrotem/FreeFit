import { db } from '..';
import { notify } from '../live';
import type { Category } from '../../domain/categories';
import type { PlannedExercise } from '../../domain/progression';
import type { Progression } from './templates';
import { syncTarget } from '../../domain/setTargets';
import { defaultTimed, type Measure } from '../../domain/measure';
import { firstAttempt, isTestKind, testResult, type TestKind, type TestResult } from '../../domain/exerciseTest';
import { restoreFinish } from './finish';
import type { Run } from '../../domain/progressionCore';
import {
  addTemplateSet,
  applyOutcome,
  dissolveLoneSupersets,
  insertTemplateExercise,
  LINKED_WITH,
  removeTemplateExercise,
  removeTemplateSet,
  renumber,
  swapPosition,
  syncLinkedFromSet,
  writeSwap,
} from './templates';

export type Workout = {
  id: number;
  date: string;
  templateId: number | null;
  templateName: string | null;
};

export type WorkoutSet = {
  id: number;
  position: number;
  weight: number;
  reps: number;
  done: boolean;
  /** Template set this was materialised from (null for ad-hoc sets or rows logged before v9). */
  templateSetId: number | null;
  /** What the template asks for, so the day can mark a set that fell short (null when ad-hoc). */
  targetWeight: number | null;
  targetReps: number | null;
};

export type WorkoutExercise = {
  id: number;
  exerciseId: number;
  exerciseName: string;
  category: Category;
  /** Counted or timed: a timed exercise's sets hold seconds where reps would go. */
  measure: Measure;
  /** Rest between sets from the template row behind it (seconds); null = the timer default, or ad-hoc. */
  restSeconds: number | null;
  position: number;
  fromTemplate: boolean;
  /** Template row this was materialised from (null for ad-hoc or pre-v6 rows). */
  templateExerciseId: number | null;
  /** Exercises sharing a group are a superset (see `domain/ordering`). Null = none. */
  supersetGroup: number | null;
  /** The template exercise's overload rule, so the day can show and change it (null when ad-hoc). */
  progression: Progression | null;
  increment: number | null;
  everyRuns: number | null;
  repMin: number | null;
  repMax: number | null;
  /** The template exercise's variety interval (0 = off; null when ad-hoc). */
  varietyEvery: number | null;
  /** Other templates whose copy of this exercise progresses with this one ("Push B"), null when not linked. */
  linkedWith: string | null;
  /** Done as a one-off test today instead of its regular sets (the sets are the attempts); null = a regular run. */
  testKind: TestKind | null;
  sets: WorkoutSet[];
};

export function getWorkout(date: string): Workout | null {
  return (
    db.getFirstSync<Workout>(
      `SELECT w.id, w.date, w.template_id AS templateId, t.name AS templateName
         FROM workouts w
         LEFT JOIN templates t ON t.id = w.template_id
        WHERE w.date = ?`,
      date,
    ) ?? null
  );
}

export function getWorkoutExercises(workoutId: number): WorkoutExercise[] {
  const exercises = db
    .getAllSync<Omit<WorkoutExercise, 'sets' | 'fromTemplate'> & { fromTemplate: number }>(
      `SELECT we.id, we.exercise_id AS exerciseId, e.name AS exerciseName, e.category, e.measure,
              te.rest_seconds AS restSeconds, we.position,
              we.from_template AS fromTemplate, we.template_exercise_id AS templateExerciseId,
              we.superset_group AS supersetGroup,
              te.progression, te.increment, te.every_runs AS everyRuns, te.rep_min AS repMin, te.rep_max AS repMax,
              te.variety_every AS varietyEvery,
              ${LINKED_WITH} AS linkedWith, we.test_kind AS testKind
         FROM workout_exercises we
         JOIN exercises e ON e.id = we.exercise_id
         LEFT JOIN template_exercises te ON te.id = we.template_exercise_id
        WHERE we.workout_id = ?
        ORDER BY we.position`,
      workoutId,
    )
    .map((e) => ({ ...e, fromTemplate: e.fromTemplate === 1, testKind: isTestKind(e.testKind) ? e.testKind : null }));
  const sets = db.getAllSync<Omit<WorkoutSet, 'done'> & { done: number; workoutExerciseId: number }>(
    `SELECT s.id, s.workout_exercise_id AS workoutExerciseId, s.position, s.weight, s.reps, s.done,
            s.template_set_id AS templateSetId, ts.target_weight AS targetWeight, ts.target_reps AS targetReps
       FROM sets s
       JOIN workout_exercises we ON we.id = s.workout_exercise_id
       LEFT JOIN template_sets ts ON ts.id = s.template_set_id
      WHERE we.workout_id = ?
      ORDER BY s.position`,
    workoutId,
  );
  return exercises.map((ex) => ({
    ...ex,
    sets: sets
      .filter((s) => s.workoutExerciseId === ex.id)
      .map(({ workoutExerciseId: _ignored, done, ...rest }) => ({ ...rest, done: done === 1 })),
  }));
}

/** Most recently used weight/reps for an exercise, preferring sets that were actually completed. Tests don't count: a 1RM single is no working set. */
export function lastValuesForExercise(exerciseId: number, beforeDate?: string): { weight: number; reps: number } | null {
  const params: (string | number)[] = [exerciseId];
  let dateClause = '';
  if (beforeDate) {
    dateClause = 'AND w.date < ?';
    params.push(beforeDate);
  }
  return (
    db.getFirstSync<{ weight: number; reps: number }>(
      `SELECT s.weight, s.reps
         FROM sets s
         JOIN workout_exercises we ON we.id = s.workout_exercise_id
         JOIN workouts w ON w.id = we.workout_id
        WHERE we.exercise_id = ? AND we.test_kind IS NULL ${dateClause}
        ORDER BY s.done DESC, w.date DESC, s.position DESC
        LIMIT 1`,
      ...params,
    ) ?? null
  );
}

/** Recent workouts locked in from a template strictly before `date`, newest first: the progression history (enough for a custom "every 4th run" with misses in between). */
export function lastWorkoutsForTemplateBefore(templateId: number, date: string, limit = 12): { id: number; date: string; lockedAt: string | null }[] {
  return db.getAllSync<{ id: number; date: string; lockedAt: string | null }>(
    'SELECT id, date, locked_at AS lockedAt FROM workouts WHERE template_id = ? AND date < ? ORDER BY date DESC LIMIT ?',
    templateId,
    date,
    limit,
  );
}

/**
 * Logged runs of one template exercise strictly before `date`, newest first, for progression to
 * read when that row is linked with another (see `planTemplate`). Only rows that are still that
 * exercise count: after a swap, the slot's old runs belong to the old exercise. A day it was
 * tested instead is no run of it.
 */
export function runsOfTemplateExercise(templateExerciseId: number, exerciseId: number, date: string, limit = 12): Run[] {
  const rows = db.getAllSync<{ weId: number; date: string; lockedAt: string | null }>(
    `SELECT we.id AS weId, w.date, w.locked_at AS lockedAt
       FROM workout_exercises we JOIN workouts w ON w.id = we.workout_id
      WHERE we.template_exercise_id = ? AND we.exercise_id = ? AND we.test_kind IS NULL AND w.template_id IS NOT NULL AND w.date < ?
      ORDER BY w.date DESC LIMIT ?`,
    templateExerciseId,
    exerciseId,
    date,
    limit,
  );
  return rows.map((r) => ({
    date: r.date,
    lockedAt: r.lockedAt,
    sets: db
      .getAllSync<{ weight: number; reps: number; done: number; templateSetId: number | null }>(
        'SELECT weight, reps, done, template_set_id AS templateSetId FROM sets WHERE workout_exercise_id = ? ORDER BY position',
        r.weId,
      )
      .map((st) => ({ ...st, done: st.done === 1 })),
  }));
}

/** Link a logged exercise (and its sets) to the template rows it should track from now on. */
export function adoptTemplate(workoutExerciseId: number, templateExerciseId: number, templateSetIds: number[]) {
  db.withTransactionSync(() => {
    db.runSync('UPDATE workout_exercises SET template_exercise_id = ?, from_template = 1 WHERE id = ?', templateExerciseId, workoutExerciseId);
    const sets = db.getAllSync<{ id: number }>('SELECT id FROM sets WHERE workout_exercise_id = ? ORDER BY position', workoutExerciseId);
    sets.forEach((s, i) => {
      if (templateSetIds[i] !== undefined) db.runSync('UPDATE sets SET template_set_id = ? WHERE id = ?', templateSetIds[i], s.id);
    });
  });
  notify();
}

/** Mark a day as coming from a template (used when a day is saved as a new template). */
export function linkWorkoutToTemplate(workoutId: number, templateId: number) {
  db.runSync('UPDATE workouts SET template_id = ?, locked_at = COALESCE(locked_at, ?) WHERE id = ?', templateId, new Date().toISOString(), workoutId);
  notify();
}

// --- progress -------------------------------------------------------------------------

/** Every session an exercise appears in, newest last, with its logged sets: the chart's input. */
export function sessionsForExercise(exerciseId: number, limit = 60): { date: string; sets: { weight: number; reps: number; done: boolean }[] }[] {
  const rows = db.getAllSync<{ date: string; weight: number; reps: number; done: number }>(
    `SELECT w.date, s.weight, s.reps, s.done
       FROM sets s
       JOIN workout_exercises we ON we.id = s.workout_exercise_id
       JOIN workouts w ON w.id = we.workout_id
      WHERE we.exercise_id = ?
      ORDER BY w.date DESC, s.position`,
    exerciseId,
  );
  const byDate = new Map<string, { weight: number; reps: number; done: boolean }[]>();
  for (const r of rows) {
    if (!byDate.has(r.date) && byDate.size >= limit) continue;
    const sets = byDate.get(r.date) ?? [];
    sets.push({ weight: r.weight, reps: r.reps, done: r.done === 1 });
    byDate.set(r.date, sets);
  }
  return [...byDate.entries()].map(([date, sets]) => ({ date, sets }));
}

export type ExerciseProgress = { exerciseId: number; name: string; category: Category; sessions: number; lastDate: string };

/** Exercises with enough history to be worth charting, most recently trained first. */
export function exercisesWithHistory(minSessions = 1): ExerciseProgress[] {
  return db.getAllSync<ExerciseProgress>(
    `SELECT e.id AS exerciseId, e.name, e.category,
            COUNT(DISTINCT w.date) AS sessions, MAX(w.date) AS lastDate
       FROM exercises e
       JOIN workout_exercises we ON we.exercise_id = e.id
       JOIN workouts w ON w.id = we.workout_id
       JOIN sets s ON s.workout_exercise_id = we.id AND s.done = 1
      GROUP BY e.id
     HAVING sessions >= ?
      ORDER BY lastDate DESC, e.name COLLATE NOCASE`,
    minSessions,
  );
}

/** Every logged strength session, for the overall chart. */
export function allStrengthSessions(limit = 120): { date: string; templateName: string | null; sets: { weight: number; reps: number; done: boolean }[] }[] {
  const dates = db.getAllSync<{ date: string; templateName: string | null }>(
    `SELECT w.date, t.name AS templateName FROM workouts w LEFT JOIN templates t ON t.id = w.template_id ORDER BY w.date DESC LIMIT ?`,
    limit,
  );
  return dates.map((d) => ({
    ...d,
    // Strength only: a timed exercise's seconds would swamp a volume made of reps.
    sets: db.getAllSync<{ weight: number; reps: number; done: number }>(
      `SELECT s.weight, s.reps, s.done
         FROM sets s
         JOIN workout_exercises we ON we.id = s.workout_exercise_id
         JOIN exercises e ON e.id = we.exercise_id
         JOIN workouts w ON w.id = we.workout_id
        WHERE w.date = ? AND e.measure = 'reps'`,
      d.date,
    ).map((r) => ({ weight: r.weight, reps: r.reps, done: r.done === 1 })),
  }));
}

/** How many sets are ticked on a day (0 when there's no workout yet). */
export function doneSetCount(date: string): number {
  return db.getFirstSync<{ n: number }>(
    `SELECT COUNT(*) AS n FROM sets s
       JOIN workout_exercises we ON we.id = s.workout_exercise_id
       JOIN workouts w ON w.id = we.workout_id
      WHERE w.date = ? AND s.done = 1`,
    date,
  )!.n;
}

/**
 * Reverse a lock-in from outside the tick path (switching the day's template). Returns false and
 * changes nothing when sets are already ticked: those are a record of what was done.
 */
export function unlockDay(date: string): boolean {
  const w = getWorkout(date);
  if (!w?.templateId) return true;
  if (doneSetCount(date) > 0) return false;
  db.withTransactionSync(() => unlockIfNothingDone(w.id));
  notify();
  return true;
}

/** How many times a template has been locked in before `date`: the auto-order rotation offset. */
export function countRunsOfTemplate(templateId: number, date: string): number {
  return db.getFirstSync<{ n: number }>('SELECT COUNT(*) AS n FROM workouts WHERE template_id = ? AND date < ?', templateId, date)!.n;
}

/** The template most recently locked in strictly before `date`: drives the cycle. */
export function lastLockedTemplateBefore(date: string): number | null {
  const row = db.getFirstSync<{ templateId: number }>(
    `SELECT template_id AS templateId FROM workouts
      WHERE template_id IS NOT NULL AND date < ?
      ORDER BY date DESC LIMIT 1`,
    date,
  );
  return row ? row.templateId : null;
}

function ensureWorkout(date: string): number {
  const existing = db.getFirstSync<{ id: number }>('SELECT id FROM workouts WHERE date = ?', date);
  if (existing) return existing.id;
  const res = db.runSync('INSERT INTO workouts (date) VALUES (?)', date);
  return Number(res.lastInsertRowId);
}

function insertWorkoutExercise(
  workoutId: number,
  exerciseId: number,
  templateExerciseId: number | null = null,
  supersetGroup: number | null = null,
): number {
  const next = db.getFirstSync<{ n: number }>(
    'SELECT COALESCE(MAX(position), -1) + 1 AS n FROM workout_exercises WHERE workout_id = ?',
    workoutId,
  )!.n;
  const res = db.runSync(
    'INSERT INTO workout_exercises (workout_id, exercise_id, position, from_template, template_exercise_id, superset_group) VALUES (?, ?, ?, ?, ?, ?)',
    workoutId,
    exerciseId,
    next,
    templateExerciseId === null ? 0 : 1,
    templateExerciseId,
    supersetGroup,
  );
  return Number(res.lastInsertRowId);
}

function insertSet(workoutExerciseId: number, position: number, weight: number, reps: number, done = false, templateSetId: number | null = null): number {
  const res = db.runSync(
    'INSERT INTO sets (workout_exercise_id, position, weight, reps, done, done_at, template_set_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
    workoutExerciseId,
    position,
    weight,
    reps,
    done ? 1 : 0,
    done ? new Date().toISOString() : null,
    templateSetId,
  );
  return Number(res.lastInsertRowId);
}

/** Add an ad-hoc exercise (not from the template) to a day, with one set pre-filled from last time. Returns the row id. */
export function addExerciseToWorkout(date: string, exerciseId: number): number {
  let weId = 0;
  db.withTransactionSync(() => {
    const workoutId = ensureWorkout(date);
    weId = insertWorkoutExercise(workoutId, exerciseId);
    const last = lastValuesForExercise(exerciseId);
    const ex = db.getFirstSync<{ category: string; measure: Measure }>('SELECT category, measure FROM exercises WHERE id = ?', exerciseId);
    const fresh = ex?.measure === 'time' ? defaultTimed(ex.category).seconds : 10;
    insertSet(weId, 0, last?.weight ?? 0, last?.reps ?? fresh);
  });
  notify();
  return weId;
}

// --- pushing a day's edits back to its template ------------------------------------------

/** Copy an ad-hoc exercise (with its sets) into the day's template and link the rows so progression pairs them. */
export function pushExerciseToTemplate(workoutExerciseId: number) {
  db.withTransactionSync(() => {
    const row = db.getFirstSync<{ exercise_id: number; template_id: number | null; template_exercise_id: number | null }>(
      `SELECT we.exercise_id, w.template_id, we.template_exercise_id
         FROM workout_exercises we JOIN workouts w ON w.id = we.workout_id WHERE we.id = ?`,
      workoutExerciseId,
    );
    if (!row || row.template_id === null || row.template_exercise_id !== null) return;
    const sets = db.getAllSync<{ id: number; weight: number; reps: number }>('SELECT id, weight, reps FROM sets WHERE workout_exercise_id = ? ORDER BY position', workoutExerciseId);
    const te = insertTemplateExercise(row.template_id, row.exercise_id, sets.length > 0 ? sets : [{ weight: 0, reps: 10 }]);
    db.runSync('UPDATE workout_exercises SET template_exercise_id = ?, from_template = 1 WHERE id = ?', te.id, workoutExerciseId);
    sets.forEach((s, i) => db.runSync('UPDATE sets SET template_set_id = ? WHERE id = ?', te.setIds[i], s.id));
  });
  notify();
}

/** Add a set to a day's exercise; with `alsoTemplate`, add the matching target set to the template and link them. */
export function addSet(workoutExerciseId: number, alsoTemplate = false) {
  db.withTransactionSync(() => {
    const last = db.getFirstSync<{ position: number; weight: number; reps: number }>(
      'SELECT position, weight, reps FROM sets WHERE workout_exercise_id = ? ORDER BY position DESC LIMIT 1',
      workoutExerciseId,
    );
    const weight = last?.weight ?? 0;
    const reps = last?.reps ?? 10;
    let templateSetId: number | null = null;
    if (alsoTemplate) {
      const te = db.getFirstSync<{ template_exercise_id: number | null }>('SELECT template_exercise_id FROM workout_exercises WHERE id = ?', workoutExerciseId);
      if (te?.template_exercise_id) templateSetId = addTemplateSet(te.template_exercise_id, { weight, reps });
    }
    insertSet(workoutExerciseId, last ? last.position + 1 : 0, weight, reps, false, templateSetId);
  });
  notify();
}

/**
 * Lock a template in for a day: materialise every exercise and set onto the workout, in the
 * plan's order (already rotated for auto-order templates), using the progression-planned
 * targets (see `planTemplate`), optionally ticking the set that triggered the lock-in. Where
 * the plan moved the targets on, the template is updated too so it keeps showing current numbers.
 */
export function lockInTemplate(
  date: string,
  templateId: number,
  plan: PlannedExercise[],
  tick?: { exerciseIndex: number; setIndex: number },
) {
  db.withTransactionSync(() => {
    // Exercise variety lands now: the slots the plan swapped take their new exercise for good.
    const swapped = plan.filter((te) => te.swap);
    if (swapped.length > 0) {
      const previous = db.getFirstSync<{ date: string }>('SELECT MAX(date) AS date FROM workouts WHERE template_id = ? AND date < ?', templateId, date)?.date ?? null;
      for (const te of swapped) {
        const swap = te.swap!;
        writeSwap(
          te.id,
          { exerciseId: swap.to.exerciseId, repMin: swap.repMin, repMax: swap.repMax },
          { weight: swap.weight, reps: swap.reps },
          { from: swap.from, since: date, progressedFrom: previous },
        );
      }
    }
    const workoutId = ensureWorkout(date);
    db.runSync(
      'UPDATE workouts SET template_id = ?, locked_at = ? WHERE id = ?',
      templateId,
      new Date().toISOString(),
      workoutId,
    );
    // Superset groups are copied across, offset past any the day's ad-hoc exercises already use.
    const groupBase = db.getFirstSync<{ n: number }>('SELECT COALESCE(MAX(superset_group), 0) AS n FROM workout_exercises WHERE workout_id = ?', workoutId)!.n;
    plan.forEach((te, exerciseIndex) => {
      const weId = insertWorkoutExercise(workoutId, te.exerciseId, te.id, te.supersetGroup === null ? null : te.supersetGroup + groupBase);
      te.planned.forEach((set, setIndex) => {
        const done = tick?.exerciseIndex === exerciseIndex && tick?.setIndex === setIndex;
        insertSet(weId, setIndex, set.weight, set.reps, done, set.templateSetId);
      });
      // Consume the run the plan was based on; rewrite the template when the targets moved.
      if (te.outcome.from) {
        applyOutcome(
          te.id,
          te.outcome.changes ? te.planned.map((s) => ({ id: s.templateSetId, weight: s.weight, reps: s.reps })) : null,
          te.outcome.from,
        );
      }
    });
  });
  notify();
}

/** `at`: when it was ticked, for a tick that reached the phone late (from the watch). */
export function toggleSetDone(setId: number, at = Date.now()) {
  db.withTransactionSync(() => {
    db.runSync(
      `UPDATE sets SET done = CASE done WHEN 1 THEN 0 ELSE 1 END,
                       done_at = CASE done WHEN 1 THEN NULL ELSE ? END
        WHERE id = ?`,
      new Date(at).toISOString(),
      setId,
    );
    const row = db.getFirstSync<{ done: number; workout_id: number }>(
      'SELECT s.done, we.workout_id FROM sets s JOIN workout_exercises we ON we.id = s.workout_exercise_id WHERE s.id = ?',
      setId,
    );
    if (row && row.done === 0) unlockIfNothingDone(row.workout_id);
  });
  notify();
}

/** The day's exercise that had a set ticked most recently, or null before the first tick. */
export function lastTickedExercise(workoutId: number): number | null {
  return (
    db.getFirstSync<{ id: number }>(
      `SELECT we.id FROM sets s JOIN workout_exercises we ON we.id = s.workout_exercise_id
        WHERE we.workout_id = ? AND s.done = 1
        ORDER BY s.done_at DESC, s.id DESC LIMIT 1`,
      workoutId,
    )?.id ?? null
  );
}

/** A day with no exercises left is no workout: drop the row so the suggestion comes back. */
function dropWorkoutIfEmpty(workoutId: number) {
  const remaining = db.getFirstSync<{ n: number }>('SELECT COUNT(*) AS n FROM workout_exercises WHERE workout_id = ?', workoutId)!.n;
  if (remaining === 0) db.runSync('DELETE FROM workouts WHERE id = ?', workoutId);
}

/**
 * Un-ticking the last ticked set reverses the lock-in: the template's exercises come off the day
 * again (ad-hoc ones stay) so the faded suggestion returns and the cycle no longer counts it.
 * Only un-ticking does this: removing sets or exercises is a deliberate edit of the day.
 */
function unlockIfNothingDone(workoutId: number) {
  const w = db.getFirstSync<{ template_id: number | null; date: string }>('SELECT template_id, date FROM workouts WHERE id = ?', workoutId);
  if (!w?.template_id) return;
  const anyDone = db.getFirstSync<{ n: number }>(
    'SELECT COUNT(*) AS n FROM sets s JOIN workout_exercises we ON we.id = s.workout_exercise_id WHERE we.workout_id = ? AND s.done = 1',
    workoutId,
  )!.n;
  if (anyDone > 0) return;
  // A finished day that is undone takes its progression back with it.
  restoreFinish(w.date);
  db.runSync('DELETE FROM workout_exercises WHERE workout_id = ? AND from_template = 1', workoutId);
  db.runSync('UPDATE workouts SET template_id = NULL, locked_at = NULL WHERE id = ?', workoutId);
  const remaining = db.getFirstSync<{ n: number }>('SELECT COUNT(*) AS n FROM workout_exercises WHERE workout_id = ?', workoutId)!.n;
  if (remaining === 0) db.runSync('DELETE FROM workouts WHERE id = ?', workoutId);
  else renumber('workout_exercises', 'position', 'workout_id = ?', [workoutId]);
}

/**
 * Edit a logged set. Beating the target carries straight back to the template, since that is
 * the new number to start from. Falling short does not: the set keeps the day's record, the
 * template keeps its target, and the day marks the set (see `setTargets`). The steppers write
 * every value they pass through, so a push is undone again if the set drops back (`syncTarget`).
 */
export function updateSet(setId: number, values: { weight?: number; reps?: number }) {
  db.withTransactionSync(() => {
    const before = db.getFirstSync<{ weight: number; reps: number }>('SELECT weight, reps FROM sets WHERE id = ?', setId);
    if (!before) return;
    if (values.weight !== undefined) {
      db.runSync('UPDATE sets SET weight = ? WHERE id = ?', Math.max(0, values.weight), setId);
    }
    if (values.reps !== undefined) {
      db.runSync('UPDATE sets SET reps = ? WHERE id = ?', Math.max(0, Math.round(values.reps)), setId);
    }
    const row = db.getFirstSync<{
      weight: number;
      reps: number;
      templateSetId: number | null;
      targetWeight: number | null;
      targetReps: number | null;
      priorWeight: number | null;
      priorReps: number | null;
    }>(
      `SELECT s.weight, s.reps, s.template_set_id AS templateSetId, ts.target_weight AS targetWeight, ts.target_reps AS targetReps,
              s.prior_target_weight AS priorWeight, s.prior_target_reps AS priorReps
         FROM sets s LEFT JOIN template_sets ts ON ts.id = s.template_set_id WHERE s.id = ?`,
      setId,
    );
    if (!row?.templateSetId || row.targetWeight === null || row.targetReps === null) return;
    const prior = row.priorWeight === null || row.priorReps === null ? null : { weight: row.priorWeight, reps: row.priorReps };
    const sync = syncTarget(row, before, { weight: row.targetWeight, reps: row.targetReps }, prior);
    // Not a hand edit of the template, so `updated_at` is left alone: progression must still
    // judge this run against these numbers rather than treating it as superseded.
    if (sync.write) {
      db.runSync('UPDATE template_sets SET target_weight = ?, target_reps = ? WHERE id = ?', sync.write.weight, sync.write.reps, row.templateSetId);
      syncLinkedFromSet(row.templateSetId);
    }
    db.runSync(
      'UPDATE sets SET prior_target_weight = ?, prior_target_reps = ? WHERE id = ?',
      sync.prior?.weight ?? null,
      sync.prior?.reps ?? null,
      setId,
    );
  });
  notify();
}

/**
 * Change a day's exercise for another before any of it has been done: the sets keep their
 * places with new numbers. The template slot is changed separately (`swapTemplateExercise`).
 */
export function swapDayExercise(workoutExerciseId: number, exerciseId: number, sets: { weight: number; reps: number }) {
  db.withTransactionSync(() => {
    db.runSync('UPDATE workout_exercises SET exercise_id = ? WHERE id = ?', exerciseId, workoutExerciseId);
    db.runSync('UPDATE sets SET weight = ?, reps = ? WHERE workout_exercise_id = ? AND done = 0', sets.weight, sets.reps, workoutExerciseId);
  });
  notify();
}

// --- one-off tests (1RM / max reps) --------------------------------------------------------

export type ExerciseTest = {
  /** The day's row the test was done on. */
  workoutExerciseId: number;
  date: string;
  exerciseId: number;
  exerciseName: string;
  category: Category;
  measure: Measure;
  kind: TestKind;
  result: TestResult;
};

/**
 * Every test with a result (an attempt ticked), newest first: one exercise's, or all of them.
 * `before` keeps only tests from earlier days, for "last time" next to today's.
 */
export function listExerciseTests(filter: { exerciseId?: number; kind?: TestKind; before?: string } = {}): ExerciseTest[] {
  const where = ['we.test_kind IS NOT NULL'];
  const params: (string | number)[] = [];
  if (filter.exerciseId !== undefined) {
    where.push('we.exercise_id = ?');
    params.push(filter.exerciseId);
  }
  if (filter.kind !== undefined) {
    where.push('we.test_kind = ?');
    params.push(filter.kind);
  }
  if (filter.before !== undefined) {
    where.push('w.date < ?');
    params.push(filter.before);
  }
  const rows = db.getAllSync<{
    weId: number;
    date: string;
    exerciseId: number;
    exerciseName: string;
    category: Category;
    measure: Measure;
    kind: string;
    weight: number | null;
    reps: number | null;
    done: number | null;
  }>(
    `SELECT we.id AS weId, w.date, we.exercise_id AS exerciseId, e.name AS exerciseName, e.category, e.measure,
            we.test_kind AS kind, s.weight, s.reps, s.done
       FROM workout_exercises we
       JOIN workouts w ON w.id = we.workout_id
       JOIN exercises e ON e.id = we.exercise_id
       LEFT JOIN sets s ON s.workout_exercise_id = we.id
      WHERE ${where.join(' AND ')}
      ORDER BY w.date DESC, we.position, s.position`,
    ...params,
  );
  const byRow = new Map<number, { head: (typeof rows)[number]; attempts: { weight: number; reps: number; done: boolean }[] }>();
  for (const r of rows) {
    if (!isTestKind(r.kind)) continue;
    const entry = byRow.get(r.weId) ?? { head: r, attempts: [] };
    if (r.weight !== null && r.reps !== null) entry.attempts.push({ weight: r.weight, reps: r.reps, done: r.done === 1 });
    byRow.set(r.weId, entry);
  }
  const out: ExerciseTest[] = [];
  for (const { head, attempts } of byRow.values()) {
    const kind = head.kind as TestKind;
    const result = testResult(kind, attempts);
    if (!result) continue;
    out.push({
      workoutExerciseId: head.weId,
      date: head.date,
      exerciseId: head.exerciseId,
      exerciseName: head.exerciseName,
      category: head.category,
      measure: head.measure,
      kind,
      result,
    });
  }
  return out;
}

/**
 * Do a day's exercise as a test instead of its regular sets: the sets planned for it make way for
 * one attempt, started from the last test of that kind or what the plan implies (`firstAttempt`).
 * Only before any of it is ticked, since ticked sets are a record of what was done; returns false
 * and changes nothing otherwise. The template is not touched.
 */
export function startExerciseTest(workoutExerciseId: number, kind: TestKind): boolean {
  const row = db.getFirstSync<{ exerciseId: number; date: string }>(
    'SELECT we.exercise_id AS exerciseId, w.date FROM workout_exercises we JOIN workouts w ON w.id = we.workout_id WHERE we.id = ?',
    workoutExerciseId,
  );
  if (!row) return false;
  const sets = db.getAllSync<{ weight: number; reps: number; done: number }>(
    'SELECT weight, reps, done FROM sets WHERE workout_exercise_id = ? ORDER BY position',
    workoutExerciseId,
  );
  if (sets.some((s) => s.done === 1)) return false;
  const last = listExerciseTests({ exerciseId: row.exerciseId, kind, before: row.date })[0]?.result ?? null;
  // A row with no sets left (all removed by hand) starts from its last regular session instead.
  const previous = sets.length > 0 ? null : lastValuesForExercise(row.exerciseId, row.date);
  const planned = sets.length > 0 ? sets : previous ? [previous] : [];
  const attempt = firstAttempt(kind, planned, last);
  db.withTransactionSync(() => {
    db.runSync('DELETE FROM sets WHERE workout_exercise_id = ?', workoutExerciseId);
    db.runSync('UPDATE workout_exercises SET test_kind = ? WHERE id = ?', kind, workoutExerciseId);
    insertSet(workoutExerciseId, 0, attempt.weight, attempt.reps);
  });
  notify();
  return true;
}

/**
 * Back to the regular sets: the attempts go, and the exercise gets the sets its template holds
 * for it (which, the day being locked in, are today's plan), linked as a lock-in links them. An
 * exercise added on the day has no template: it gets one set from its last regular session.
 */
export function endExerciseTest(workoutExerciseId: number) {
  db.withTransactionSync(() => {
    const row = db.getFirstSync<{ exerciseId: number; templateExerciseId: number | null; date: string; category: string; measure: Measure }>(
      `SELECT we.exercise_id AS exerciseId, we.template_exercise_id AS templateExerciseId, w.date, e.category, e.measure
         FROM workout_exercises we JOIN workouts w ON w.id = we.workout_id JOIN exercises e ON e.id = we.exercise_id
        WHERE we.id = ?`,
      workoutExerciseId,
    );
    if (!row) return;
    db.runSync('DELETE FROM sets WHERE workout_exercise_id = ?', workoutExerciseId);
    db.runSync('UPDATE workout_exercises SET test_kind = NULL WHERE id = ?', workoutExerciseId);
    const targets =
      row.templateExerciseId === null
        ? []
        : db.getAllSync<{ id: number; weight: number; reps: number }>(
            'SELECT id, target_weight AS weight, target_reps AS reps FROM template_sets WHERE template_exercise_id = ? ORDER BY position',
            row.templateExerciseId,
          );
    if (targets.length > 0) {
      targets.forEach((t, i) => insertSet(workoutExerciseId, i, t.weight, t.reps, false, t.id));
    } else {
      const last = lastValuesForExercise(row.exerciseId, row.date);
      insertSet(workoutExerciseId, 0, last?.weight ?? 0, last?.reps ?? (row.measure === 'time' ? defaultTimed(row.category).seconds : 10));
    }
  });
  notify();
}

/** Remove a set from the day; with `alsoTemplate`, the template set it came from goes too. */
export function removeSet(setId: number, alsoTemplate = false) {
  let templateSetId: number | null = null;
  db.withTransactionSync(() => {
    const row = db.getFirstSync<{ workout_exercise_id: number; workout_id: number; template_set_id: number | null }>(
      'SELECT s.workout_exercise_id, we.workout_id, s.template_set_id FROM sets s JOIN workout_exercises we ON we.id = s.workout_exercise_id WHERE s.id = ?',
      setId,
    );
    db.runSync('DELETE FROM sets WHERE id = ?', setId);
    if (row) {
      renumber('sets', 'position', 'workout_exercise_id = ?', [row.workout_exercise_id]);
      templateSetId = row.template_set_id;
    }
  });
  // The template helpers run their own transactions, so they go after ours.
  if (alsoTemplate && templateSetId !== null) removeTemplateSet(templateSetId);
  notify();
}

/** Remove an exercise from the day; with `alsoTemplate`, the template exercise it came from goes too. */
export function removeWorkoutExercise(id: number, alsoTemplate = false) {
  let templateExerciseId: number | null = null;
  db.withTransactionSync(() => {
    const row = db.getFirstSync<{ workout_id: number; template_exercise_id: number | null }>('SELECT workout_id, template_exercise_id FROM workout_exercises WHERE id = ?', id);
    db.runSync('DELETE FROM workout_exercises WHERE id = ?', id);
    if (row) {
      renumber('workout_exercises', 'position', 'workout_id = ?', [row.workout_id]);
      dissolveLoneSupersets('workout_exercises', row.workout_id);
      dropWorkoutIfEmpty(row.workout_id);
      templateExerciseId = row.template_exercise_id;
    }
  });
  if (alsoTemplate && templateExerciseId !== null) removeTemplateExercise(templateExerciseId);
  notify();
}

export function moveWorkoutExercise(id: number, direction: -1 | 1) {
  const row = db.getFirstSync<{ workout_id: number }>('SELECT workout_id FROM workout_exercises WHERE id = ?', id);
  if (!row) return;
  swapPosition('workout_exercises', 'workout_id = ?', [row.workout_id], id, direction);
  notify();
}


export type DayMarker = { categories: Category[]; stretch: boolean; hiit: boolean; yoga: boolean };

/** Which days in a month have something logged, for the calendar dots. */
export function getMonthMarkers(year: number, month: number): Record<string, DayMarker> {
  const prefix = `${year}-${String(month).padStart(2, '0')}-%`;
  const rows = db.getAllSync<{ date: string; category: Category }>(
    `SELECT DISTINCT w.date, e.category
       FROM workouts w
       JOIN workout_exercises we ON we.workout_id = w.id
       JOIN exercises e ON e.id = we.exercise_id
      WHERE w.date LIKE ?
      ORDER BY w.date, we.position`,
    prefix,
  );
  const stretches = db.getAllSync<{ date: string }>(
    `SELECT DISTINCT s.date FROM stretch_sessions s
       JOIN stretch_items i ON i.session_id = s.id
      WHERE s.date LIKE ?`,
    prefix,
  );
  const hiit = db.getAllSync<{ date: string }>(
    `SELECT DISTINCT s.date FROM hiit_sessions s JOIN hiit_items i ON i.session_id = s.id WHERE s.date LIKE ?`,
    prefix,
  );
  const out: Record<string, DayMarker> = {};
  const at = (date: string) => (out[date] ??= { categories: [], stretch: false, hiit: false, yoga: false });
  for (const r of rows) {
    const m = at(r.date);
    if (!m.categories.includes(r.category)) m.categories.push(r.category);
  }
  for (const r of stretches) at(r.date).stretch = true;
  for (const r of hiit) at(r.date).hiit = true;
  // A run is cardio too: it marks the day the same way. Yoga from the watch has its own mark.
  for (const r of db.getAllSync<{ date: string; yoga: number }>("SELECT DISTINCT date, sport = 'yoga' AS yoga FROM runs WHERE date LIKE ?", prefix)) {
    if (r.yoga) at(r.date).yoga = true;
    else at(r.date).hiit = true;
  }
  return out;
}
