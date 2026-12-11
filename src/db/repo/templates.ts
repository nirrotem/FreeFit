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
 * progression within [repMin, repMax], stepping every `everyRuns` good runs; 'linear' adds the
 * kg step every `everyRuns` good runs and never touches the reps; 'none' means the targets only
 * change by hand (the switch on the card).
 */
export type Progression = 'auto' | 'linear' | 'none';

export type TemplateExercise = {
  id: number;
  exerciseId: number;
  exerciseName: string;
  category: Category;
  /** Counted or timed: a timed exercise's targets are seconds and it has no progression. */
  measure: Measure;
  /** Rest between sets in this template (seconds), its own and nobody else's; null = the rest timer's default. */
  restSeconds: number | null;
  position: number;
  progression: Progression;
  /** kg added when every set reaches the top of the rep range ('auto'), or on every step ('linear'). */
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
  /** Rows sharing a link group are the same exercise in other templates, progressing as one. Null = not linked. */
  linkGroup: number | null;
  /** When this row took over its group's numbers: its own runs before then don't count. */
  linkedAt: string | null;
  /** Names of the other templates it is linked with ("Push B, Upper"), null when not linked. */
  linkedWith: string | null;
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

/**
 * SQL for the names of the other templates a template-exercise row (aliased `te`) is linked with,
 * comma-separated, or NULL when it isn't linked. Shared with the day's query.
 */
export const LINKED_WITH = `(SELECT GROUP_CONCAT(lt.name, ', ') FROM template_exercises lte JOIN templates lt ON lt.id = lte.template_id
                              WHERE te.link_group IS NOT NULL AND lte.link_group = te.link_group AND lte.id <> te.id)`;

export function getTemplateExercises(templateId: number): TemplateExercise[] {
  const exercises = db
    .getAllSync<Omit<TemplateExercise, 'sets'>>(
      `SELECT te.id, te.exercise_id AS exerciseId, e.name AS exerciseName, e.category, e.measure,
              te.rest_seconds AS restSeconds, te.position,
              te.progression, te.increment, te.every_runs AS everyRuns, te.rep_min AS repMin, te.rep_max AS repMax,
              te.last_progressed_from AS lastProgressedFrom, te.superset_group AS supersetGroup,
              te.variety_every AS varietyEvery, te.variety_from AS varietyFrom, te.since, te.swapped_from AS swappedFrom,
              te.link_group AS linkGroup, te.linked_at AS linkedAt, ${LINKED_WITH} AS linkedWith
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

/** Shortest rest that can be set, matching the timer settings. */
const MIN_REST = 5;

/**
 * Rest between sets for one exercise in one template (null = the rest timer's default). It is
 * the template row's own on purpose: the same lift on a heavy day and a volume day wants
 * different rests, so neither other templates nor linked partners (`syncLinked`) share it. It
 * stays with the slot when variety swaps the exercise in it.
 */
export function setTemplateExerciseRest(templateExerciseId: number, seconds: number | null) {
  const rest = seconds === null || !(seconds > 0) ? null : Math.max(MIN_REST, Math.round(seconds));
  db.runSync('UPDATE template_exercises SET rest_seconds = ? WHERE id = ?', rest, templateExerciseId);
  notify();
}

/** Read fresh at tick time, so a rest changed mid-workout applies to the very next set. */
export function getTemplateExerciseRest(templateExerciseId: number): number | null {
  return (
    db.getFirstSync<{ rest: number | null }>('SELECT rest_seconds AS rest FROM template_exercises WHERE id = ?', templateExerciseId)?.rest ?? null
  );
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
  // A slot that becomes another exercise is no longer the one its partners are doing.
  db.runSync('UPDATE template_exercises SET link_group = NULL WHERE id = ?', templateExerciseId);
  dissolveLoneLinks();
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
    db.runSync('DELETE FROM template_exercises WHERE template_id = ?', id);
    dissolveLoneLinks();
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
        WHERE we.exercise_id = ? AND we.test_kind IS NULL ORDER BY s.done DESC, w.date DESC, s.position DESC LIMIT 1`,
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
    dissolveLoneLinks();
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
  syncLinked(templateExerciseId);
  notify();
  return Number(res.lastInsertRowId);
}

/** Hand edit of a target; stamps updated_at so progression knows the edit is newer than the last run. */
export function updateTemplateSet(id: number, values: { targetWeight?: number; targetReps?: number }) {
  db.withTransactionSync(() => {
    if (values.targetWeight !== undefined) {
      db.runSync('UPDATE template_sets SET target_weight = ?, updated_at = ? WHERE id = ?', Math.max(0, values.targetWeight), nowIso(), id);
    }
    if (values.targetReps !== undefined) {
      db.runSync('UPDATE template_sets SET target_reps = ?, updated_at = ? WHERE id = ?', Math.max(0, Math.round(values.targetReps)), nowIso(), id);
    }
    syncLinkedFromSet(id);
  });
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
    syncLinked(templateExerciseId);
  });
  notify();
}

/** The numbers behind the rule: the kg step and how many good runs it waits for. */
export function setProgressionRule(templateExerciseId: number, rule: { increment?: number; everyRuns?: number }) {
  db.withTransactionSync(() => writeProgressionRule(templateExerciseId, rule));
  notify();
}

/** The writes of `setProgressionRule`, for a caller already inside a transaction (SQLite can't nest them). */
export function writeProgressionRule(templateExerciseId: number, rule: { increment?: number; everyRuns?: number }) {
  if (rule.increment !== undefined) db.runSync('UPDATE template_exercises SET increment = ? WHERE id = ?', Math.max(0, rule.increment), templateExerciseId);
  if (rule.everyRuns !== undefined) db.runSync('UPDATE template_exercises SET every_runs = ? WHERE id = ?', Math.max(1, Math.round(rule.everyRuns)), templateExerciseId);
  syncLinked(templateExerciseId);
}

export function setRepRange(templateExerciseId: number, repMin: number, repMax: number) {
  db.withTransactionSync(() => writeRepRange(templateExerciseId, repMin, repMax));
  notify();
}

/** The writes of `setRepRange`, for a caller already inside a transaction. */
export function writeRepRange(templateExerciseId: number, repMin: number, repMax: number) {
  const min = Math.max(1, Math.round(repMin));
  const max = Math.max(min + 1, Math.round(repMax));
  db.runSync('UPDATE template_exercises SET rep_min = ?, rep_max = ? WHERE id = ?', min, max, templateExerciseId);
  syncLinked(templateExerciseId);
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
  syncLinked(templateExerciseId);
}

export function removeTemplateSet(id: number) {
  db.withTransactionSync(() => {
    const row = db.getFirstSync<{ template_exercise_id: number }>(
      'SELECT template_exercise_id FROM template_sets WHERE id = ?',
      id,
    );
    // Linked rows lose the set in the same place, not just their last one.
    if (row) {
      const index = setIdsOf(row.template_exercise_id).indexOf(id);
      for (const partner of linkPartners(row.template_exercise_id)) {
        const theirs = setIdsOf(partner)[index];
        if (theirs === undefined) continue;
        deleteTemplateSetRow(theirs);
        renumber('template_sets', 'position', 'template_exercise_id = ?', [partner]);
      }
    }
    deleteTemplateSetRow(id);
    if (row) {
      renumber('template_sets', 'position', 'template_exercise_id = ?', [row.template_exercise_id]);
      syncLinked(row.template_exercise_id);
    }
  });
  notify();
}

/** Drop one target set; logged sets that came from it keep their numbers and lose the link. */
function deleteTemplateSetRow(id: number) {
  db.runSync('UPDATE sets SET template_set_id = NULL WHERE template_set_id = ?', id);
  db.runSync('DELETE FROM template_sets WHERE id = ?', id);
}

const setIdsOf = (templateExerciseId: number) =>
  db.getAllSync<{ id: number }>('SELECT id FROM template_sets WHERE template_exercise_id = ? ORDER BY position', templateExerciseId).map((r) => r.id);

// --- linked exercises ---------------------------------------------------------------------
// The same exercise in two templates can be linked so it progresses as one: every row in a link
// group holds the same sets, targets and rule, and progression reads all of their runs (see
// `planTemplate` and `domain/linkedHistory`). Every write that changes a linked row's sets or rule
// ends with `syncLinked`, which copies that row onto its partners.

/** The other rows in a template exercise's link group (empty when it isn't linked). */
export function linkPartners(templateExerciseId: number): number[] {
  return db
    .getAllSync<{ id: number }>(
      `SELECT o.id FROM template_exercises me
         JOIN template_exercises o ON o.link_group = me.link_group AND o.id <> me.id
        WHERE me.id = ? AND me.link_group IS NOT NULL
        ORDER BY o.id`,
      templateExerciseId,
    )
    .map((r) => r.id);
}

/**
 * Make every partner of a row identical to it: the rule, the run it last progressed from, and the
 * sets (count, targets and hand-edit times, by position). Runs inside the caller's transaction.
 */
export function syncLinked(templateExerciseId: number) {
  const partners = linkPartners(templateExerciseId);
  if (partners.length === 0) return;
  const rule = db.getFirstSync<{
    progression: string;
    increment: number;
    every_runs: number;
    rep_min: number | null;
    rep_max: number | null;
    last_progressed_from: string | null;
  }>('SELECT progression, increment, every_runs, rep_min, rep_max, last_progressed_from FROM template_exercises WHERE id = ?', templateExerciseId);
  if (!rule) return;
  const sets = db.getAllSync<{ target_weight: number; target_reps: number; updated_at: string | null }>(
    'SELECT target_weight, target_reps, updated_at FROM template_sets WHERE template_exercise_id = ? ORDER BY position',
    templateExerciseId,
  );
  for (const partner of partners) {
    db.runSync(
      'UPDATE template_exercises SET progression = ?, increment = ?, every_runs = ?, rep_min = ?, rep_max = ?, last_progressed_from = ? WHERE id = ?',
      rule.progression,
      rule.increment,
      rule.every_runs,
      rule.rep_min,
      rule.rep_max,
      rule.last_progressed_from,
      partner,
    );
    const theirs = setIdsOf(partner);
    sets.forEach((st, i) => {
      if (theirs[i] !== undefined) {
        db.runSync(
          'UPDATE template_sets SET position = ?, target_weight = ?, target_reps = ?, updated_at = ? WHERE id = ?',
          i,
          st.target_weight,
          st.target_reps,
          st.updated_at,
          theirs[i],
        );
      } else {
        db.runSync(
          'INSERT INTO template_sets (template_exercise_id, position, target_weight, target_reps, updated_at) VALUES (?, ?, ?, ?, ?)',
          partner,
          i,
          st.target_weight,
          st.target_reps,
          st.updated_at,
        );
      }
    });
    theirs.slice(sets.length).forEach(deleteTemplateSetRow);
  }
}

/** What progression needs to read a partner's runs: its set ids in order, and when it joined. */
export function linkedRowInfo(templateExerciseId: number): { setIds: number[]; linkedAt: string | null } {
  const row = db.getFirstSync<{ linkedAt: string | null }>('SELECT linked_at AS linkedAt FROM template_exercises WHERE id = ?', templateExerciseId);
  return { setIds: setIdsOf(templateExerciseId), linkedAt: row?.linkedAt ?? null };
}

/** `syncLinked` for the row a target set belongs to. */
export function syncLinkedFromSet(templateSetId: number) {
  const row = db.getFirstSync<{ te: number }>('SELECT template_exercise_id AS te FROM template_sets WHERE id = ?', templateSetId);
  if (row) syncLinked(row.te);
}

/** A link of one is no link: clear groups left with a single member, anywhere. */
export function dissolveLoneLinks() {
  db.runSync(
    `UPDATE template_exercises SET link_group = NULL
      WHERE link_group IN (SELECT link_group FROM template_exercises WHERE link_group IS NOT NULL GROUP BY link_group HAVING COUNT(*) = 1)`,
  );
}

export type LinkTarget = { id: number; templateName: string; sets: { weight: number; reps: number }[] };

const targetsOf = (templateExerciseId: number) =>
  db.getAllSync<{ weight: number; reps: number }>(
    'SELECT target_weight AS weight, target_reps AS reps FROM template_sets WHERE template_exercise_id = ? ORDER BY position',
    templateExerciseId,
  );

/**
 * What linking a row would involve: the row itself (its template and targets) and the rows it
 * could be linked with, which are the same counted exercise in the other templates of its
 * schedule, not already in its group.
 */
export function linkOptions(templateExerciseId: number): { self: LinkTarget; candidates: LinkTarget[] } | null {
  const me = db.getFirstSync<{ templateName: string; measure: string }>(
    `SELECT t.name AS templateName, e.measure FROM template_exercises te
       JOIN templates t ON t.id = te.template_id JOIN exercises e ON e.id = te.exercise_id
      WHERE te.id = ?`,
    templateExerciseId,
  );
  if (!me) return null;
  const self = { id: templateExerciseId, templateName: me.templateName, sets: targetsOf(templateExerciseId) };
  if (me.measure !== 'reps') return { self, candidates: [] };
  const rows = db.getAllSync<{ id: number; templateName: string }>(
    `SELECT o.id, t.name AS templateName
       FROM template_exercises me
       JOIN templates mt ON mt.id = me.template_id
       JOIN template_exercises o ON o.exercise_id = me.exercise_id AND o.template_id <> me.template_id
       JOIN templates t ON t.id = o.template_id AND t.schedule_id IS mt.schedule_id
      WHERE me.id = ? AND (me.link_group IS NULL OR o.link_group IS NULL OR o.link_group <> me.link_group)
      ORDER BY t.position, o.position`,
    templateExerciseId,
  );
  return { self, candidates: rows.map((r) => ({ ...r, sets: targetsOf(r.id) })) };
}

/**
 * Link two rows (and whatever each is already linked with) so they progress as one. `keep` says
 * whose numbers the group carries on from: the other side takes them over, and its own runs from
 * before now stop counting, since they were done against other targets.
 */
export function linkTemplateExercises(templateExerciseId: number, partnerId: number, keep: 'mine' | 'theirs') {
  if (templateExerciseId === partnerId) return;
  db.withTransactionSync(() => {
    const groupOf = (id: number) => db.getFirstSync<{ g: number | null }>('SELECT link_group AS g FROM template_exercises WHERE id = ?', id);
    const mine = groupOf(templateExerciseId);
    const theirs = groupOf(partnerId);
    if (!mine || !theirs) return;
    const [winner, loser] = keep === 'mine' ? [templateExerciseId, partnerId] : [partnerId, templateExerciseId];
    const winners = [winner, ...linkPartners(winner)];
    const losers = [loser, ...linkPartners(loser)];
    const group = mine.g ?? theirs.g ?? db.getFirstSync<{ n: number }>('SELECT COALESCE(MAX(link_group), 0) + 1 AS n FROM template_exercises')!.n;
    const now = nowIso();
    for (const id of winners) db.runSync('UPDATE template_exercises SET link_group = ? WHERE id = ?', group, id);
    for (const id of losers) db.runSync('UPDATE template_exercises SET link_group = ?, linked_at = ? WHERE id = ?', group, now, id);
    syncLinked(winner);
  });
  notify();
}

/** Take a row out of its link group. It keeps the numbers it has; from now on it progresses alone. */
export function unlinkTemplateExercise(templateExerciseId: number) {
  db.withTransactionSync(() => {
    db.runSync('UPDATE template_exercises SET link_group = NULL WHERE id = ?', templateExerciseId);
    dissolveLoneLinks();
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
