import { db } from '..';
import { notify } from '../live';
import { activeScheduleId } from './schedules';
import type { Category } from '../../domain/categories';
import { anchorRange, inferProfile } from '../../domain/exerciseProfile';
import { defaultTimed, type Measure } from '../../domain/measure';

export type Template = {
  id: number;
  name: string;
  position: number;
  /** Rotate the starting exercise one unit further along on every run (see `rotateForRun`). */
  autoOrder: boolean;
  exerciseCount: number;
};

export type TemplateSet = {
  id: number;
  position: number;
  targetWeight: number;
  targetReps: number;
  /** ISO time of the last hand edit (null if only ever set by seeding/progression). */
  updatedAt: string | null;
};

/**
 * How an exercise's targets move on each successful run of the template: 'auto' is double
 * progression within [repMin, repMax], stepping every `everyRuns` good runs; 'none' means the
 * targets only change by hand (the switch on the card).
 */
export type Progression = 'auto' | 'none';

export type TemplateExercise = {
  id: number;
  exerciseId: number;
  exerciseName: string;
  category: Category;
  /** Counted or timed: a timed exercise's targets are seconds and it has no progression. */
  measure: Measure;
  /** The exercise's own rest between sets (seconds); null = the rest timer's default. */
  restSeconds: number | null;
  position: number;
  progression: Progression;
  /** kg added when every set reaches the top of the rep range. */
  increment: number;
  /** How many good runs a step waits for (1 = every run). */
  everyRuns: number;
  /** Rep range for 'auto' progression; null until auto has been chosen (then filled from the inferred profile). */
  repMin: number | null;
  repMax: number | null;
  /** Date of the workout whose result last changed the targets: stops a re-lock applying it twice. */
  lastProgressedFrom: string | null;
  /** Exercises sharing a group are a superset: done back to back, one rest per round. Null = none. */
  supersetGroup: number | null;
  /** Swap for a close variation every this many runs of the template; 0 = never. */
  varietyEvery: number;
  /** The template's run count when it last changed (or the setting was made): the count starts there. */
  varietyFrom: number;
  /** When it joined the template by a swap (null if it was there from the start). */
  since: string | null;
  /** The exercise it replaced in its last swap. */
  swappedFrom: string | null;
  sets: TemplateSet[];
};

const DEFAULT_SETS = 3;
const DEFAULT_REPS = 10;
const nowIso = () => new Date().toISOString();

type TemplateRow = Omit<Template, 'autoOrder'> & { autoOrder: number };
const TEMPLATE_COLUMNS = 't.id, t.name, t.position, t.auto_order AS autoOrder, COUNT(te.id) AS exerciseCount';
const toTemplate = (r: TemplateRow): Template => ({ ...r, autoOrder: r.autoOrder === 1 });

export function listTemplates(): Template[] {
  return db
    .getAllSync<TemplateRow>(
      `SELECT ${TEMPLATE_COLUMNS}
         FROM templates t
         LEFT JOIN template_exercises te ON te.template_id = t.id
        WHERE t.schedule_id = (SELECT id FROM schedules WHERE kind = 'workout' AND active = 1)
        GROUP BY t.id
        ORDER BY t.position`,
    )
    .map(toTemplate);
}

export function getTemplate(id: number): Template | null {
  const row = db.getFirstSync<TemplateRow>(
    `SELECT ${TEMPLATE_COLUMNS}
       FROM templates t
       LEFT JOIN template_exercises te ON te.template_id = t.id
      WHERE t.id = ?
      GROUP BY t.id`,
    id,
  );
  return row ? toTemplate(row) : null;
}

export function getTemplateExercises(templateId: number): TemplateExercise[] {
  const exercises = db
    .getAllSync<Omit<TemplateExercise, 'sets'>>(
      `SELECT te.id, te.exercise_id AS exerciseId, e.name AS exerciseName, e.category, e.measure,
              e.rest_seconds AS restSeconds, te.position,
              te.progression, te.increment, te.every_runs AS everyRuns, te.rep_min AS repMin, te.rep_max AS repMax,
              te.last_progressed_from AS lastProgressedFrom, te.superset_group AS supersetGroup,
              te.variety_every AS varietyEvery, te.variety_from AS varietyFrom, te.since, te.swapped_from AS swappedFrom
         FROM template_exercises te
         JOIN exercises e ON e.id = te.exercise_id
        WHERE te.template_id = ?
        ORDER BY te.position`,
      templateId,
    );
  const sets = db.getAllSync<TemplateSet & { templateExerciseId: number }>(
    `SELECT ts.id, ts.template_exercise_id AS templateExerciseId, ts.position,
            ts.target_weight AS targetWeight, ts.target_reps AS targetReps, ts.updated_at AS updatedAt
       FROM template_sets ts
       JOIN template_exercises te ON te.id = ts.template_exercise_id
      WHERE te.template_id = ?
      ORDER BY ts.position`,
    templateId,
  );
  return exercises.map((ex) => ({
    ...ex,
    sets: sets.filter((s) => s.templateExerciseId === ex.id),
  }));
}

export function createTemplate(name: string, scheduleId = activeScheduleId('workout')): number {
  const next = db.getFirstSync<{ n: number }>('SELECT COALESCE(MAX(position), -1) + 1 AS n FROM templates WHERE schedule_id = ?', scheduleId)!.n;
  const res = db.runSync('INSERT INTO templates (name, position, schedule_id) VALUES (?, ?, ?)', name, next, scheduleId);
  notify();
  return Number(res.lastInsertRowId);
}

export function renameTemplate(id: number, name: string) {
  db.runSync('UPDATE templates SET name = ? WHERE id = ?', name, id);
  notify();
}

export function setAutoOrder(id: number, on: boolean) {
  db.runSync('UPDATE templates SET auto_order = ? WHERE id = ?', on ? 1 : 0, id);
  notify();
}

/**
 * Have one exercise swap for a close variation every `every` runs of its template, or never (0).
 * The count starts from now, so switching it on doesn't swap anything on the very next workout.
 */
export function setExerciseVariety(templateExerciseId: number, every: number) {
  db.runSync(
    `UPDATE template_exercises SET variety_every = ?,
            variety_from = (SELECT COUNT(*) FROM workouts w WHERE w.template_id = template_exercises.template_id)
      WHERE id = ?`,
    Math.max(0, Math.round(every)),
    templateExerciseId,
  );
  notify();
}

/**
 * Put another exercise in a template slot: same sets, new movement. Its targets start from
 * `sets`, its rep range from the new exercise, and progression begins afresh: runs of the old
 * exercise (up to `progressedFrom`) are never judged against the new one.
 */
export function swapTemplateExercise(...args: Parameters<typeof writeSwap>) {
  db.withTransactionSync(() => writeSwap(...args));
  notify();
}

/** The writes of a swap, for a caller already inside a transaction (SQLite can't nest them). */
export function writeSwap(
  templateExerciseId: number,
  to: { exerciseId: number; repMin: number | null; repMax: number | null },
  sets: { weight: number; reps: number },
  info: { from: string; since: string; progressedFrom: string | null },
) {
  db.runSync(
    // Its variety count restarts too: the next swap is a full interval away, whether this one was
    // due or picked by hand. Runs on the swap day itself count as before it.
    `UPDATE template_exercises SET exercise_id = ?, rep_min = ?, rep_max = ?, since = ?, swapped_from = ?, last_progressed_from = ?,
            variety_from = (SELECT COUNT(*) FROM workouts w WHERE w.template_id = template_exercises.template_id AND w.date <= ?)
      WHERE id = ?`,
    to.exerciseId,
    to.repMin,
    to.repMax,
    info.since,
    info.from,
    info.progressedFrom,
    info.since,
    templateExerciseId,
  );
  db.runSync('UPDATE template_sets SET target_weight = ?, target_reps = ?, updated_at = NULL WHERE template_exercise_id = ?', sets.weight, sets.reps, templateExerciseId);
}

/** Logged rows keep plain integer links to template rows; drop them when the template rows go so history falls back to exercise identity. */
function detachLoggedRows(templateExerciseIds: number[]) {
  for (const id of templateExerciseIds) {
    db.runSync('UPDATE workout_exercises SET template_exercise_id = NULL WHERE template_exercise_id = ?', id);
    db.runSync(
      'UPDATE sets SET template_set_id = NULL WHERE template_set_id IN (SELECT id FROM template_sets WHERE template_exercise_id = ?)',
      id,
    );
  }
}

export function deleteTemplate(id: number) {
  db.withTransactionSync(() => {
    const ids = db.getAllSync<{ id: number }>('SELECT id FROM template_exercises WHERE template_id = ?', id).map((r) => r.id);
    detachLoggedRows(ids);
    db.runSync('DELETE FROM templates WHERE id = ?', id);
    renumber('templates', 'position', '1 = 1', []);
  });
  notify();
}

/** Swap a template with its neighbour in the cycle order. */
export function moveTemplate(id: number, direction: -1 | 1) {
  swapPosition('templates', '1 = 1', [], id, direction);
  notify();
}

export function addExerciseToTemplate(templateId: number, exerciseId: number) {
  db.withTransactionSync(() => {
    const last = db.getFirstSync<{ weight: number }>(
      `SELECT s.weight FROM sets s
         JOIN workout_exercises we ON we.id = s.workout_exercise_id
         JOIN workouts w ON w.id = we.workout_id
        WHERE we.exercise_id = ? ORDER BY s.done DESC, w.date DESC, s.position DESC LIMIT 1`,
      exerciseId,
    );
    const ex = db.getFirstSync<{ name: string; category: Category; measure: Measure }>('SELECT name, category, measure FROM exercises WHERE id = ?', exerciseId);
    if (ex?.measure === 'time') {
      // A timed exercise starts as one cardio session or a few short holds, not a rep count.
      const { sets, seconds } = defaultTimed(ex.category);
      insertTemplateExercise(templateId, exerciseId, Array.from({ length: sets }, () => ({ weight: 0, reps: seconds })));
      return;
    }
    // Start at the bottom of the inferred range.
    const reps = ex ? inferProfile(ex.name, ex.category).repMin : DEFAULT_REPS;
    insertTemplateExercise(templateId, exerciseId, Array.from({ length: DEFAULT_SETS }, () => ({ weight: last?.weight ?? 0, reps })));
  });
  notify();
}

/**
 * Append an exercise to a template with the given sets (auto progression, profile-based
 * increment and rep range; timed exercises get no progression). Returns the new ids so a day's rows can
 * be linked to them.
 */
export function insertTemplateExercise(templateId: number, exerciseId: number, sets: { weight: number; reps: number }[]): { id: number; setIds: number[] } {
  const next = db.getFirstSync<{ n: number }>(
    'SELECT COALESCE(MAX(position), -1) + 1 AS n FROM template_exercises WHERE template_id = ?',
    templateId,
  )!.n;
  const ex = db.getFirstSync<{ name: string; category: Category; measure: Measure }>('SELECT name, category, measure FROM exercises WHERE id = ?', exerciseId);
  const profile = ex ? inferProfile(ex.name, ex.category) : null;
  // Progression works in reps; a timed exercise only moves when a set beats its time.
  const progression: Progression = ex?.measure === 'time' ? 'none' : 'auto';
  const res = db.runSync(
    'INSERT INTO template_exercises (template_id, exercise_id, position, progression, increment, rep_min, rep_max) VALUES (?, ?, ?, ?, ?, ?, ?)',
    templateId,
    exerciseId,
    next,
    progression,
    profile?.increment ?? 2.5,
    profile?.repMin ?? null,
    profile?.repMax ?? null,
  );
  const id = Number(res.lastInsertRowId);
  const setIds = sets.map(
    (s, i) =>
      Number(
        db.runSync('INSERT INTO template_sets (template_exercise_id, position, target_weight, target_reps) VALUES (?, ?, ?, ?)', id, i, s.weight, s.reps)
          .lastInsertRowId,
      ),
  );
  return { id, setIds };
}

export function removeTemplateExercise(id: number) {
  db.withTransactionSync(() => {
    const row = db.getFirstSync<{ template_id: number }>('SELECT template_id FROM template_exercises WHERE id = ?', id);
    detachLoggedRows([id]);
    db.runSync('DELETE FROM template_exercises WHERE id = ?', id);
    if (row) {
      renumber('template_exercises', 'position', 'template_id = ?', [row.template_id]);
      dissolveLoneSupersets('template_exercises', row.template_id);
    }
  });
  notify();
}

export function moveTemplateExercise(id: number, direction: -1 | 1) {
  const row = db.getFirstSync<{ template_id: number }>('SELECT template_id FROM template_exercises WHERE id = ?', id);
  if (!row) return;
  swapPosition('template_exercises', 'template_id = ?', [row.template_id], id, direction);
  notify();
}

/** Append a set copying the last one's targets (or the given values); returns its id. */
export function addTemplateSet(templateExerciseId: number, values?: { weight: number; reps: number }): number {
  const last = db.getFirstSync<{ position: number; target_weight: number; target_reps: number }>(
    'SELECT position, target_weight, target_reps FROM template_sets WHERE template_exercise_id = ? ORDER BY position DESC LIMIT 1',
    templateExerciseId,
  );
  const res = db.runSync(
    'INSERT INTO template_sets (template_exercise_id, position, target_weight, target_reps) VALUES (?, ?, ?, ?)',
    templateExerciseId,
    last ? last.position + 1 : 0,
    values ? values.weight : last ? last.target_weight : 0,
    values ? values.reps : last ? last.target_reps : DEFAULT_REPS,
  );
  notify();
  return Number(res.lastInsertRowId);
}

/** Hand edit of a target; stamps updated_at so progression knows the edit is newer than the last run. */
export function updateTemplateSet(id: number, values: { targetWeight?: number; targetReps?: number }) {
  if (values.targetWeight !== undefined) {
    db.runSync('UPDATE template_sets SET target_weight = ?, updated_at = ? WHERE id = ?', Math.max(0, values.targetWeight), nowIso(), id);
  }
  if (values.targetReps !== undefined) {
    db.runSync('UPDATE template_sets SET target_reps = ?, updated_at = ? WHERE id = ?', Math.max(0, Math.round(values.targetReps)), nowIso(), id);
  }
  notify();
}

export function setProgression(templateExerciseId: number, progression: Progression) {
  db.withTransactionSync(() => {
    db.runSync('UPDATE template_exercises SET progression = ? WHERE id = ?', progression, templateExerciseId);
    // First time auto is chosen: seed the rep range from the exercise's profile, fitted to current targets.
    const row = db.getFirstSync<{ rep_min: number | null; name: string; category: Category }>(
      `SELECT te.rep_min, e.name, e.category FROM template_exercises te JOIN exercises e ON e.id = te.exercise_id WHERE te.id = ?`,
      templateExerciseId,
    );
    if (progression === 'auto' && row && row.rep_min === null) {
      const reps = db.getAllSync<{ target_reps: number }>('SELECT target_reps FROM template_sets WHERE template_exercise_id = ?', templateExerciseId);
      const range = anchorRange(inferProfile(row.name, row.category), reps.map((r) => r.target_reps));
      db.runSync('UPDATE template_exercises SET rep_min = ?, rep_max = ? WHERE id = ?', range.repMin, range.repMax, templateExerciseId);
    }
  });
  notify();
}

/** The numbers behind the rule: the kg step and how many good runs it waits for. */
export function setProgressionRule(templateExerciseId: number, rule: { increment?: number; everyRuns?: number }) {
  if (rule.increment !== undefined) db.runSync('UPDATE template_exercises SET increment = ? WHERE id = ?', Math.max(0, rule.increment), templateExerciseId);
  if (rule.everyRuns !== undefined) db.runSync('UPDATE template_exercises SET every_runs = ? WHERE id = ?', Math.max(1, Math.round(rule.everyRuns)), templateExerciseId);
  notify();
}

export function setRepRange(templateExerciseId: number, repMin: number, repMax: number) {
  const min = Math.max(1, Math.round(repMin));
  const max = Math.max(min + 1, Math.round(repMax));
  db.runSync('UPDATE template_exercises SET rep_min = ?, rep_max = ? WHERE id = ?', min, max, templateExerciseId);
  notify();
}

/**
 * Record that a run has been consumed and (when the plan changed the targets) write the new
 * targets back so the template always shows the current numbers. Not a hand edit, so
 * `updated_at` is left alone.
 */
export function applyOutcome(templateExerciseId: number, sets: { id: number; weight: number; reps: number }[] | null, fromDate: string) {
  if (sets) {
    for (const s of sets) {
      db.runSync('UPDATE template_sets SET target_weight = ?, target_reps = ? WHERE id = ?', s.weight, s.reps, s.id);
    }
  }
  db.runSync('UPDATE template_exercises SET last_progressed_from = ? WHERE id = ?', fromDate, templateExerciseId);
}

export function removeTemplateSet(id: number) {
  db.withTransactionSync(() => {
    const row = db.getFirstSync<{ template_exercise_id: number }>(
      'SELECT template_exercise_id FROM template_sets WHERE id = ?',
      id,
    );
    db.runSync('UPDATE sets SET template_set_id = NULL WHERE template_set_id = ?', id);
    db.runSync('DELETE FROM template_sets WHERE id = ?', id);
    if (row) renumber('template_sets', 'position', 'template_exercise_id = ?', [row.template_exercise_id]);
  });
  notify();
}

// --- supersets ----------------------------------------------------------------
// Shared by template rows (scoped by template_id) and a day's logged rows (scoped by workout_id).

export type SupersetTable = 'template_exercises' | 'workout_exercises';
const scopeColumn = (table: SupersetTable) => (table === 'template_exercises' ? 'template_id' : 'workout_id');

/**
 * Put `id` in a superset with `partnerId`, joining the partner's group if it has one, otherwise
 * starting a new one, and re-sequence so the group's members sit together where its first
 * member was, since a superset is done back to back.
 */
export function linkSuperset(table: SupersetTable, id: number, partnerId: number) {
  const scope = scopeColumn(table);
  db.withTransactionSync(() => {
    const me = db.getFirstSync<{ scope: number }>(`SELECT ${scope} AS scope FROM ${table} WHERE id = ?`, id);
    const partner = db.getFirstSync<{ scope: number; grp: number | null }>(`SELECT ${scope} AS scope, superset_group AS grp FROM ${table} WHERE id = ?`, partnerId);
    if (!me || !partner || me.scope !== partner.scope || id === partnerId) return;
    const group =
      partner.grp ??
      db.getFirstSync<{ n: number }>(`SELECT COALESCE(MAX(superset_group), 0) + 1 AS n FROM ${table} WHERE ${scope} = ?`, me.scope)!.n;
    db.runSync(`UPDATE ${table} SET superset_group = ? WHERE id IN (?, ?)`, group, id, partnerId);
    const rows = db.getAllSync<{ id: number; grp: number | null }>(`SELECT id, superset_group AS grp FROM ${table} WHERE ${scope} = ? ORDER BY position`, me.scope);
    const members = rows.filter((r) => r.grp === group).map((r) => r.id);
    const ordered = rows.flatMap((r) => (r.grp !== group ? [r.id] : r.id === members[0] ? members : []));
    ordered.forEach((rid, i) => db.runSync(`UPDATE ${table} SET position = ? WHERE id = ?`, i, rid));
    dissolveLoneSupersets(table, me.scope); // `id` may have left a group with one member behind
  });
  notify();
}

export function unlinkSuperset(table: SupersetTable, id: number) {
  const scope = scopeColumn(table);
  db.withTransactionSync(() => {
    const row = db.getFirstSync<{ scope: number }>(`SELECT ${scope} AS scope FROM ${table} WHERE id = ?`, id);
    db.runSync(`UPDATE ${table} SET superset_group = NULL WHERE id = ?`, id);
    if (row) dissolveLoneSupersets(table, row.scope);
  });
  notify();
}

/** A superset of one is no superset: clear groups left with a single member. */
export function dissolveLoneSupersets(table: SupersetTable, scopeId: number) {
  db.runSync(
    `UPDATE ${table} SET superset_group = NULL
      WHERE ${scopeColumn(table)} = ? AND superset_group IN (
        SELECT superset_group FROM ${table} WHERE ${scopeColumn(table)} = ? GROUP BY superset_group HAVING COUNT(*) = 1)`,
    scopeId,
    scopeId,
  );
}

// --- position helpers -------------------------------------------------------

/** Re-assign 0..n-1 positions within a scope, preserving current order. */
export function renumber(table: string, column: string, where: string, params: number[]) {
  const rows = db.getAllSync<{ id: number }>(`SELECT id FROM ${table} WHERE ${where} ORDER BY ${column}`, ...params);
  rows.forEach((r, i) => db.runSync(`UPDATE ${table} SET ${column} = ? WHERE id = ?`, i, r.id));
}

/** Persist a full new order (ids in the order they should appear). */
export function setOrder(table: string, ids: number[]) {
  db.withTransactionSync(() => {
    ids.forEach((id, i) => db.runSync(`UPDATE ${table} SET position = ? WHERE id = ?`, i, id));
  });
  notify();
}

export function swapPosition(table: string, where: string, params: number[], id: number, direction: -1 | 1) {
  db.withTransactionSync(() => {
    renumber(table, 'position', where, params);
    const me = db.getFirstSync<{ position: number }>(`SELECT position FROM ${table} WHERE id = ?`, id);
    if (!me) return;
    const other = db.getFirstSync<{ id: number }>(
      `SELECT id FROM ${table} WHERE ${where} AND position = ?`,
      ...params,
      me.position + direction,
    );
    if (!other) return;
    db.runSync(`UPDATE ${table} SET position = ? WHERE id = ?`, me.position + direction, id);
    db.runSync(`UPDATE ${table} SET position = ? WHERE id = ?`, me.position, other.id);
  });
}
