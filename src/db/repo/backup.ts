import { db } from '..';
import { notify } from '../live';
import { parseCsvRecords, toCsv } from '../../domain/csv';
import { activeScheduleId } from './schedules';
import { dissolveLoneLinks } from './templates';
import { measureFor } from '../../domain/measure';
import { isTestKind } from '../../domain/exerciseTest';
import { todayKey } from '../../domain/dates';
import { finishWorkout } from '../../domain/finishWorkout';
import { nameKey as key, planForDay, progressedFromRuns, targetSetOwners, varietyFromRuns } from '../../domain/restore';

/**
 * Backup and restore as one CSV. Every row starts with a `record` column saying what it is, so
 * a single file can hold the catalogues, the routines and the whole training history, and a
 * spreadsheet can filter it into readable tables.
 *
 * Restoring merges rather than replaces: rows are matched by their natural keys (a name, or a
 * date and position), so importing the same file twice changes nothing the second time.
 */

/** Columns, in the order they appear. Blank where a record type doesn't use them. */
const COLUMNS = [
  'record',
  'name',
  'category',
  'parent',
  'position',
  'set_no',
  'weight',
  'reps',
  'seconds',
  'work',
  'rest',
  'rounds',
  'rounds_done',
  'kind',
  'schedule',
  'progression',
  'increment',
  'every_runs',
  'rep_min',
  'rep_max',
  'superset',
  'variety_every',
  'auto_order',
  'date',
  'done',
  'two_sided',
  'value',
  'measure',
  'link',
  'progressed_from',
  'variety_from',
] as const;

type Column = (typeof COLUMNS)[number];
type Row = Partial<Record<Column, string | number | null>>;

export type ExportParts = {
  /** Catalogues, templates and routines: what you need to start again on a new phone. */
  templates: boolean;
  /** Every logged day: the numbers behind the charts. */
  history: boolean;
};

const s = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const bool = (v: unknown) => (v ? '1' : '0');

/**
 * Settings that belong to this phone rather than to the person: ids whose secret half sits in
 * this phone's keychain (Friends, intervals.icu), a run still being recorded, and what a finished
 * workout changed (kept by row id, which means nothing in another database). Carried to another
 * install they'd point at things that aren't there, so they never travel.
 */
const isPhoneSetting = (key: string) =>
  key === 'seed_version' ||
  key === 'social_id' ||
  key === 'social_synced_at' ||
  key === 'run_live' ||
  key.startsWith('intervals_') ||
  key.startsWith('finished:');

function rowsToCsv(rows: Row[]): string {
  return toCsv([[...COLUMNS], ...rows.map((r) => COLUMNS.map((c) => s(r[c])))]);
}

// --- export -----------------------------------------------------------------------------

function templateRows(): Row[] {
  const rows: Row[] = [];

  for (const e of db.getAllSync<{ name: string; category: string; measure: string }>('SELECT name, category, measure FROM exercises ORDER BY name')) {
    rows.push({ record: 'exercise', name: e.name, category: e.category, measure: e.measure });
  }
  for (const st of db.getAllSync<{ name: string; area: string; two_sided: number; default_seconds: number; default_reps: number }>(
    'SELECT name, area, two_sided, default_seconds, default_reps FROM stretches ORDER BY name',
  )) {
    rows.push({ record: 'stretch', name: st.name, category: st.area, seconds: st.default_seconds, reps: st.default_reps, two_sided: bool(st.two_sided) });
  }
  for (const h of db.getAllSync<{ name: string; category: string; kind: string; work_seconds: number; rest_seconds: number; rounds: number }>(
    'SELECT name, category, kind, work_seconds, rest_seconds, rounds FROM hiit_exercises ORDER BY name',
  )) {
    rows.push({ record: 'hiit_exercise', name: h.name, category: h.category, kind: h.kind, work: h.work_seconds, rest: h.rest_seconds, rounds: h.rounds });
  }
  for (const c of db.getAllSync<{ kind: string; name: string; color: string; position: number }>('SELECT kind, name, color, position FROM categories ORDER BY kind, position')) {
    rows.push({ record: 'category', name: c.name, kind: c.kind, value: c.color, position: c.position });
  }

  for (const sc of db.getAllSync<{ kind: string; name: string; position: number; active: number }>(
    'SELECT kind, name, position, active FROM schedules ORDER BY kind, position',
  )) {
    rows.push({ record: 'schedule', name: sc.name, kind: sc.kind, position: sc.position, value: bool(sc.active) });
  }

  for (const t of db.getAllSync<{ id: number; name: string; position: number; auto_order: number; schedule: string | null }>(
    `SELECT t.id, t.name, t.position, t.auto_order, s.name AS schedule
       FROM templates t LEFT JOIN schedules s ON s.id = t.schedule_id ORDER BY t.position`,
  )) {
    rows.push({ record: 'template', name: t.name, position: t.position, auto_order: bool(t.auto_order), schedule: t.schedule });
    const exercises = db.getAllSync<{
      id: number;
      name: string;
      position: number;
      progression: string;
      increment: number;
      every_runs: number;
      rep_min: number | null;
      rep_max: number | null;
      superset_group: number | null;
      variety_every: number;
      variety_from: number;
      link_group: number | null;
      last_progressed_from: string | null;
      rest_seconds: number | null;
    }>(
      `SELECT te.id, e.name, te.position, te.progression, te.increment, te.every_runs, te.rep_min, te.rep_max, te.superset_group, te.variety_every,
              te.variety_from, te.link_group, te.last_progressed_from, te.rest_seconds
         FROM template_exercises te JOIN exercises e ON e.id = te.exercise_id
        WHERE te.template_id = ? ORDER BY te.position`,
      t.id,
    );
    for (const ex of exercises) {
      rows.push({
        record: 'template_exercise',
        parent: t.name,
        schedule: t.schedule,
        name: ex.name,
        position: ex.position,
        progression: ex.progression,
        increment: ex.increment,
        every_runs: ex.every_runs,
        rep_min: ex.rep_min,
        rep_max: ex.rep_max,
        superset: ex.superset_group,
        variety_every: ex.variety_every,
        link: ex.link_group,
        // Its rest between sets in this template; empty = the timer's default.
        rest: ex.rest_seconds,
        // Where progression and variety have got to, so a restore carries on rather than restarting.
        progressed_from: ex.last_progressed_from,
        variety_from: ex.variety_from,
      });
      for (const set of db.getAllSync<{ position: number; target_weight: number; target_reps: number }>(
        'SELECT position, target_weight, target_reps FROM template_sets WHERE template_exercise_id = ? ORDER BY position',
        ex.id,
      )) {
        rows.push({
          record: 'template_set',
          parent: t.name,
          schedule: t.schedule,
          name: ex.name,
          position: ex.position,
          set_no: set.position,
          weight: set.target_weight,
          reps: set.target_reps,
        });
      }
    }
  }

  for (const t of db.getAllSync<{ id: number; name: string; position: number; schedule: string | null }>(
    `SELECT t.id, t.name, t.position, s.name AS schedule
       FROM stretch_templates t LEFT JOIN schedules s ON s.id = t.schedule_id ORDER BY t.position`,
  )) {
    rows.push({ record: 'stretch_routine', name: t.name, position: t.position, schedule: t.schedule });
    for (const item of db.getAllSync<{ name: string; seconds: number; reps: number; position: number }>(
      `SELECT s.name, i.seconds, i.reps, i.position FROM stretch_template_items i JOIN stretches s ON s.id = i.stretch_id
        WHERE i.template_id = ? ORDER BY i.position`,
      t.id,
    )) {
      rows.push({ record: 'stretch_routine_item', parent: t.name, schedule: t.schedule, name: item.name, seconds: item.seconds, reps: item.reps, position: item.position });
    }
  }

  for (const t of db.getAllSync<{ id: number; name: string; position: number; schedule: string | null }>(
    `SELECT t.id, t.name, t.position, s.name AS schedule
       FROM hiit_templates t LEFT JOIN schedules s ON s.id = t.schedule_id ORDER BY t.position`,
  )) {
    rows.push({ record: 'hiit_routine', name: t.name, position: t.position, schedule: t.schedule });
    for (const item of db.getAllSync<{ name: string; kind: string; work_seconds: number; rest_seconds: number; rounds: number; position: number }>(
      'SELECT name, kind, work_seconds, rest_seconds, rounds, position FROM hiit_template_items WHERE template_id = ? ORDER BY position',
      t.id,
    )) {
      rows.push({ record: 'hiit_routine_item', parent: t.name, schedule: t.schedule, name: item.name, kind: item.kind, work: item.work_seconds, rest: item.rest_seconds, rounds: item.rounds, position: item.position });
    }
  }

  for (const setting of db.getAllSync<{ key: string; value: string }>('SELECT key, value FROM settings ORDER BY key')) {
    if (!isPhoneSetting(setting.key)) rows.push({ record: 'setting', name: setting.key, value: setting.value });
  }
  return rows;
}

function historyRows(): Row[] {
  const rows: Row[] = [];

  // A day names its plan's block too: two blocks may each have a "Push".
  for (const w of db.getAllSync<{ id: number; date: string; template: string | null; schedule: string | null }>(
    `SELECT w.id, w.date, t.name AS template, sc.name AS schedule
       FROM workouts w LEFT JOIN templates t ON t.id = w.template_id LEFT JOIN schedules sc ON sc.id = t.schedule_id
      ORDER BY w.date`,
  )) {
    rows.push({ record: 'workout', date: w.date, parent: w.template, schedule: w.schedule });
    // A set of an exercise done as a test that day (1RM, max reps) carries the test's kind.
    for (const set of db.getAllSync<{ name: string; category: string; ex_pos: number; set_pos: number; weight: number; reps: number; done: number; test: string | null }>(
      `SELECT e.name, e.category, we.position AS ex_pos, s.position AS set_pos, s.weight, s.reps, s.done, we.test_kind AS test
         FROM sets s
         JOIN workout_exercises we ON we.id = s.workout_exercise_id
         JOIN exercises e ON e.id = we.exercise_id
        WHERE we.workout_id = ? ORDER BY we.position, s.position`,
      w.id,
    )) {
      rows.push({
        record: 'workout_set',
        date: w.date,
        name: set.name,
        category: set.category,
        position: set.ex_pos,
        set_no: set.set_pos,
        weight: set.weight,
        reps: set.reps,
        done: bool(set.done),
        kind: set.test,
      });
    }
  }

  for (const session of db.getAllSync<{ id: number; date: string; template: string | null; schedule: string | null }>(
    `SELECT s.id, s.date, t.name AS template, sc.name AS schedule
       FROM stretch_sessions s LEFT JOIN stretch_templates t ON t.id = s.template_id LEFT JOIN schedules sc ON sc.id = t.schedule_id
      ORDER BY s.date`,
  )) {
    rows.push({ record: 'stretch_day', date: session.date, parent: session.template, schedule: session.schedule });
    for (const item of db.getAllSync<{ name: string; seconds: number; reps: number; position: number; done: number }>(
      `SELECT s.name, i.seconds, i.reps, i.position, i.done FROM stretch_items i JOIN stretches s ON s.id = i.stretch_id
        WHERE i.session_id = ? ORDER BY i.position`,
      session.id,
    )) {
      rows.push({ record: 'stretch_log', date: session.date, name: item.name, seconds: item.seconds, reps: item.reps, position: item.position, done: bool(item.done) });
    }
  }

  for (const session of db.getAllSync<{ id: number; date: string; template: string | null; schedule: string | null }>(
    `SELECT s.id, s.date, t.name AS template, sc.name AS schedule
       FROM hiit_sessions s LEFT JOIN hiit_templates t ON t.id = s.template_id LEFT JOIN schedules sc ON sc.id = t.schedule_id
      ORDER BY s.date`,
  )) {
    rows.push({ record: 'hiit_day', date: session.date, parent: session.template, schedule: session.schedule });
    for (const item of db.getAllSync<{ name: string; kind: string; work_seconds: number; rest_seconds: number; rounds: number; rounds_done: number; position: number; done: number }>(
      'SELECT name, kind, work_seconds, rest_seconds, rounds, rounds_done, position, done FROM hiit_items WHERE session_id = ? ORDER BY position',
      session.id,
    )) {
      rows.push({
        record: 'hiit_log',
        date: session.date,
        name: item.name,
        kind: item.kind,
        work: item.work_seconds,
        rest: item.rest_seconds,
        rounds: item.rounds,
        rounds_done: item.rounds_done,
        position: item.position,
        done: bool(item.done),
      });
    }
  }
  return rows;
}

export function exportCsv(parts: ExportParts): string {
  return rowsToCsv([...(parts.templates ? templateRows() : []), ...(parts.history ? historyRows() : [])]);
}

/** Rough size for the confirmation line, without building the file twice. */
export function exportCounts(): { templates: number; workouts: number; sets: number } {
  const one = (sql: string) => db.getFirstSync<{ n: number }>(sql)!.n;
  return {
    templates: one('SELECT COUNT(*) AS n FROM templates') + one('SELECT COUNT(*) AS n FROM stretch_templates') + one('SELECT COUNT(*) AS n FROM hiit_templates'),
    workouts: one('SELECT COUNT(*) AS n FROM workouts') + one('SELECT COUNT(*) AS n FROM stretch_sessions') + one('SELECT COUNT(*) AS n FROM hiit_sessions'),
    sets: one('SELECT COUNT(*) AS n FROM sets'),
  };
}

// --- import -----------------------------------------------------------------------------

export type ImportSummary = { templates: number; routines: number; days: number; sets: number; skipped: number };

export type ImportOptions = {
  /**
   * Clear this phone's plans, blocks and logged days first, so the file becomes everything there
   * is (moving to a new phone, or over from another copy of the app). Catalogues, categories,
   * cardio and settings stay; the file's own are merged on top as usual.
   */
  replace?: boolean;
};

const num = (v: string, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};
const flag = (v: string) => v === '1' || v.toLowerCase() === 'true';

/** Find a row by name, or make one: the backbone of merging rather than duplicating. */
function idByName(table: string, name: string, insert: () => number): number {
  const row = db.getFirstSync<{ id: number }>(`SELECT id FROM ${table} WHERE name = ? COLLATE NOCASE`, name);
  return row ? row.id : insert();
}

/** True when there is anything an import could mix into: a plan, a block or a logged day. */
export function hasPlansOrHistory(): boolean {
  return ['templates', 'stretch_templates', 'hiit_templates', 'workouts', 'stretch_sessions', 'hiit_sessions'].some(
    (table) => db.getFirstSync(`SELECT 1 FROM ${table} LIMIT 1`) !== null,
  );
}

/** Children before parents, so nothing relies on a cascade. */
function clearPlansAndHistory() {
  for (const table of [
    'sets',
    'workout_exercises',
    'workouts',
    'stretch_items',
    'stretch_sessions',
    'hiit_items',
    'hiit_sessions',
    'day_plans',
    'template_sets',
    'template_exercises',
    'templates',
    'stretch_template_items',
    'stretch_templates',
    'hiit_template_items',
    'hiit_templates',
    'schedules',
  ]) {
    db.runSync(`DELETE FROM ${table}`);
  }
  // What finished workouts changed, kept to take a finish back: those days are gone.
  db.runSync("DELETE FROM settings WHERE key LIKE 'finished:%'");
}

type PlanKind = 'workout' | 'stretch' | 'hiit';
const PLAN_TABLE: Record<PlanKind, string> = { workout: 'templates', stretch: 'stretch_templates', hiit: 'hiit_templates' };

/** A plan this file created or refilled, with what's in it, so the file's own rows find it first. */
type FilePlan = { id: number; name: string; schedule: string; scheduleId: number; items: Set<string> };

/**
 * Read a backup back in. Anything already there keeps its place: templates and catalogue
 * entries are matched by name and refilled, and a logged day that already exists is left alone
 * rather than duplicated.
 *
 * Rows are tied to the plans this same file brings wherever it can, never to a same-named plan
 * elsewhere: two blocks can each hold a "Push", and older files don't say which block a target
 * set or a logged day belongs to. The logged days are then joined back to their plan's rows, so
 * progression and exercise variety carry on from where the file left off instead of restarting.
 */
export function importCsv(text: string, options: ImportOptions = {}): ImportSummary {
  const records = parseCsvRecords(text);
  const summary: ImportSummary = { templates: 0, routines: 0, days: 0, sets: 0, skipped: 0 };
  if (records.length === 0) return summary;

  const by = (record: string) => records.filter((r) => r.record === record);
  /** Each row's place in the file. */
  const placeOf = new Map(records.map((r, index) => [r, index]));
  const exerciseId = (name: string, category = 'Back') =>
    idByName('exercises', name, () =>
      Number(db.runSync('INSERT INTO exercises (name, category, measure) VALUES (?, ?, ?)', name, category, measureFor(name, category)).lastInsertRowId),
    );
  const stretchId = (name: string) =>
    idByName('stretches', name, () => Number(db.runSync('INSERT INTO stretches (name, two_sided) VALUES (?, 0)', name).lastInsertRowId));

  /** Each template's newest day from the file, finished once the import is in (see the end). */
  const toFinish: string[] = [];

  db.withTransactionSync(() => {
    if (options.replace) clearPlansAndHistory();

    for (const r of by('category')) {
      db.runSync(
        'INSERT OR IGNORE INTO categories (kind, name, color, position) VALUES (?, ?, ?, ?)',
        r.kind || 'exercise',
        r.name,
        r.value || '#8E8E93',
        num(r.position, 100),
      );
    }
    for (const r of by('exercise')) {
      const id = exerciseId(r.name, r.category || 'Back');
      // Files from before timed exercises have no measure: the exercise keeps whatever it has.
      if (r.measure === 'time' || r.measure === 'reps') db.runSync('UPDATE exercises SET measure = ? WHERE id = ?', r.measure, id);
    }
    // Files from the short while rest was kept per exercise carry it on the exercise row: it
    // becomes the starting rest of that exercise's template rows, as migration v30 did.
    const restOf = (v: string | undefined) => {
      const n = num(v ?? '', 0);
      return n > 0 ? Math.max(5, Math.round(n)) : null;
    };
    const legacyRest = new Map(by('exercise').map((r) => [key(r.name), restOf(r.rest)]));
    for (const r of by('stretch')) {
      const id = stretchId(r.name);
      db.runSync(
        'UPDATE stretches SET area = ?, two_sided = ?, default_seconds = ?, default_reps = ? WHERE id = ?',
        r.category || 'Full Body',
        flag(r.two_sided) ? 1 : 0,
        num(r.seconds, 60),
        num(r.reps),
        id,
      );
    }
    for (const r of by('hiit_exercise')) {
      idByName('hiit_exercises', r.name, () =>
        Number(
          db.runSync(
            'INSERT INTO hiit_exercises (name, category, kind, work_seconds, rest_seconds, rounds) VALUES (?, ?, ?, ?, ?, ?)',
            r.name,
            r.category || 'Machine',
            r.kind || 'interval',
            num(r.work, 30),
            num(r.rest, 30),
            num(r.rounds, 8),
          ).lastInsertRowId,
        ),
      );
    }

    // --- schedules: the blocks plans are filed under, matched by name within their own tab
    for (const r of by('schedule')) {
      const kind = r.kind === 'stretch' || r.kind === 'hiit' ? r.kind : 'workout';
      const found = db.getFirstSync<{ id: number }>('SELECT id FROM schedules WHERE kind = ? AND name = ? COLLATE NOCASE', kind, r.name);
      const id = found
        ? found.id
        : Number(db.runSync('INSERT INTO schedules (kind, name, position, active) VALUES (?, ?, ?, 0)', kind, r.name, num(r.position)).lastInsertRowId);
      if (flag(r.value)) {
        db.runSync('UPDATE schedules SET active = 0 WHERE kind = ?', kind);
        db.runSync('UPDATE schedules SET active = 1 WHERE id = ?', id);
      }
    }

    /** The block a plan names, or the tab's active one when the file predates schedules. */
    const scheduleFor = (kind: PlanKind, name: string | undefined) => {
      if (name) {
        const row = db.getFirstSync<{ id: number }>('SELECT id FROM schedules WHERE kind = ? AND name = ? COLLATE NOCASE', kind, name);
        if (row) return row.id;
      }
      return activeScheduleId(kind);
    };

    /**
     * A plan is identified by its block and its name together: two schedules may each hold a
     * "Push", and matching on the name alone would merge them into one and lose a block's worth
     * of work. A file written before schedules existed has no block, so those fall back to the
     * tab's active one and match by name as they always did.
     */
    const planByName = (table: string, name: string, scheduleId: number, insert: () => number) => {
      const found = db.getFirstSync<{ id: number }>(
        `SELECT id FROM ${table} WHERE name = ? COLLATE NOCASE AND schedule_id = ?`,
        name,
        scheduleId,
      );
      return found ? found.id : insert();
    };

    const filePlans: Record<PlanKind, FilePlan[]> = { workout: [], stretch: [], hiit: [] };
    const remember = (kind: PlanKind, id: number, name: string, schedule: string | undefined, scheduleId: number) =>
      filePlans[kind].push({ id, name: key(name), schedule: key(schedule), scheduleId, items: new Set() });

    /**
     * The plan a child row belongs to: one of this file's own, matched on the block too when the
     * row names it. Only a row whose plan the file doesn't carry looks further, at plans already
     * here, where a file written before schedules existed has the name alone to go on.
     */
    const planFor = (kind: PlanKind, name: string, schedule: string | undefined): FilePlan | { id: number; items?: undefined } | null => {
      const own = filePlans[kind].find((p) => p.name === key(name) && (!schedule || p.schedule === key(schedule)));
      if (own) return own;
      const table = PLAN_TABLE[kind];
      return schedule
        ? db.getFirstSync<{ id: number }>(`SELECT id FROM ${table} WHERE name = ? COLLATE NOCASE AND schedule_id = ?`, name, scheduleFor(kind, schedule))
        : db.getFirstSync<{ id: number }>(`SELECT id FROM ${table} WHERE name = ? COLLATE NOCASE`, name);
    };

    // --- templates: rebuilt from the file so the import is the source of truth for their contents
    for (const r of by('template')) {
      const scheduleId = scheduleFor('workout', r.schedule);
      const id = planByName('templates', r.name, scheduleId, () =>
        Number(
          db.runSync('INSERT INTO templates (name, position, schedule_id) VALUES (?, ?, ?)', r.name, num(r.position), scheduleId).lastInsertRowId,
        ),
      );
      db.runSync('UPDATE templates SET position = ?, auto_order = ? WHERE id = ?', num(r.position), flag(r.auto_order) ? 1 : 0, id);
      db.runSync('DELETE FROM template_exercises WHERE template_id = ?', id);
      remember('workout', id, r.name, r.schedule, scheduleId);
      summary.templates++;
    }
    // Link groups are numbered afresh: the file's numbers may already be in use here.
    const links = new Map<string, number>();
    const linkFor = (value: string | undefined) => {
      if (!value) return null;
      if (!links.has(value)) links.set(value, db.getFirstSync<{ n: number }>('SELECT COALESCE(MAX(link_group), 0) + 1 AS n FROM template_exercises')!.n);
      return links.get(value)!;
    };
    /** Template-exercise rows written here, by their place in the file, with what the file says of their progress. */
    const fileRows = new Map<number, { id: number; templateId: number; varietyEvery: number; progressedFrom?: string; varietyFrom?: string }>();
    for (const r of by('template_exercise')) {
      const t = planFor('workout', r.parent, r.schedule);
      if (!t) {
        summary.skipped++;
        continue;
      }
      const varietyEvery = num(r.variety_every, 0);
      const id = Number(
        db.runSync(
          `INSERT INTO template_exercises (template_id, exercise_id, position, progression, increment, every_runs, rep_min, rep_max, superset_group, variety_every, link_group, rest_seconds)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          t.id,
          exerciseId(r.name, r.category || 'Back'),
          num(r.position),
          r.progression === 'none' || r.progression === 'linear' ? r.progression : 'auto',
          num(r.increment, 2.5),
          num(r.every_runs, 1),
          r.rep_min === '' ? null : num(r.rep_min),
          r.rep_max === '' ? null : num(r.rep_max),
          r.superset === '' ? null : num(r.superset),
          // Files from before per-exercise variety have no column: off.
          varietyEvery,
          // Files from before linked exercises have no column: not linked.
          linkFor(r.link),
          // Files from before rest per template row have none: the default (or the exercise's, above).
          restOf(r.rest) ?? legacyRest.get(key(r.name)) ?? null,
        ).lastInsertRowId,
      );
      t.items?.add(key(r.name));
      // `undefined` when the file has no such column (older files): worked out from the history below.
      fileRows.set(placeOf.get(r)!, { id, templateId: t.id, varietyEvery, progressedFrom: r.progressed_from, varietyFrom: r.variety_from });
    }
    dissolveLoneLinks();

    // A target set goes with the exercise row written just before it (see `targetSetOwners`);
    // a file that was re-sorted falls back to a lookup.
    const ownerOf = targetSetOwners(records);
    for (const r of by('template_set')) {
      const owner = ownerOf.get(placeOf.get(r)!);
      let teId = owner === undefined ? undefined : fileRows.get(owner)?.id;
      if (teId === undefined) {
        const t = planFor('workout', r.parent, r.schedule);
        teId =
          (t &&
            db.getFirstSync<{ id: number }>(
              `SELECT te.id FROM template_exercises te JOIN exercises e ON e.id = te.exercise_id
                WHERE te.template_id = ? AND e.name = ? COLLATE NOCASE AND te.position = ?`,
              t.id,
              r.name,
              num(r.position),
            )?.id) ??
          undefined;
      }
      if (teId === undefined) {
        summary.skipped++;
        continue;
      }
      db.runSync(
        'INSERT INTO template_sets (template_exercise_id, position, target_weight, target_reps) VALUES (?, ?, ?, ?)',
        teId,
        num(r.set_no),
        num(r.weight),
        num(r.reps, 10),
      );
    }

    for (const r of by('stretch_routine')) {
      const scheduleId = scheduleFor('stretch', r.schedule);
      const id = planByName('stretch_templates', r.name, scheduleId, () =>
        Number(
          db.runSync('INSERT INTO stretch_templates (name, position, schedule_id) VALUES (?, ?, ?)', r.name, num(r.position), scheduleId).lastInsertRowId,
        ),
      );
      db.runSync('UPDATE stretch_templates SET position = ? WHERE id = ?', num(r.position), id);
      db.runSync('DELETE FROM stretch_template_items WHERE template_id = ?', id);
      remember('stretch', id, r.name, r.schedule, scheduleId);
      summary.routines++;
    }
    for (const r of by('stretch_routine_item')) {
      const t = planFor('stretch', r.parent, r.schedule);
      if (!t) {
        summary.skipped++;
        continue;
      }
      db.runSync(
        'INSERT INTO stretch_template_items (template_id, stretch_id, seconds, reps, position) VALUES (?, ?, ?, ?, ?)',
        t.id,
        stretchId(r.name),
        num(r.seconds, 60),
        num(r.reps),
        num(r.position),
      );
      t.items?.add(key(r.name));
    }

    for (const r of by('hiit_routine')) {
      const scheduleId = scheduleFor('hiit', r.schedule);
      const id = planByName('hiit_templates', r.name, scheduleId, () =>
        Number(
          db.runSync('INSERT INTO hiit_templates (name, position, schedule_id) VALUES (?, ?, ?)', r.name, num(r.position), scheduleId).lastInsertRowId,
        ),
      );
      db.runSync('UPDATE hiit_templates SET position = ? WHERE id = ?', num(r.position), id);
      db.runSync('DELETE FROM hiit_template_items WHERE template_id = ?', id);
      remember('hiit', id, r.name, r.schedule, scheduleId);
      summary.routines++;
    }
    for (const r of by('hiit_routine_item')) {
      const t = planFor('hiit', r.parent, r.schedule);
      if (!t) {
        summary.skipped++;
        continue;
      }
      db.runSync(
        'INSERT INTO hiit_template_items (template_id, name, kind, work_seconds, rest_seconds, rounds, position) VALUES (?, ?, ?, ?, ?, ?, ?)',
        t.id,
        r.name,
        r.kind || 'interval',
        num(r.work, 30),
        num(r.rest, 30),
        num(r.rounds, 8),
        num(r.position),
      );
      t.items?.add(key(r.name));
    }

    const here = (name: string) => db.getFirstSync<{ value: string }>('SELECT value FROM settings WHERE key = ?', name)?.value ?? '';
    for (const r of by('setting')) {
      if (isPhoneSetting(r.name)) continue;
      let value = r.value;
      // The first-run tips: what was answered on this phone stands. A backup can add the tips it
      // has seen, or turn them off, but never brings back a tour that was turned down here.
      if (r.name === 'tips_seen') value = [...new Set([...here(r.name).split(','), ...value.split(',')].filter(Boolean))].join(',');
      if (r.name === 'tips_off' || r.name === 'tips_asked') value = here(r.name) === 'yes' || value === 'yes' ? 'yes' : 'no';
      db.runSync('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', r.name, value);
    }

    // --- history: a day that is already logged is left exactly as it is

    /** What was done on each day, by name: tells apart same-named plans when the day doesn't name its block. */
    const doneOn = (record: string) => {
      const out = new Map<string, string[]>();
      for (const r of by(record)) out.set(r.date, [...(out.get(r.date) ?? []), key(r.name)]);
      return out;
    };
    const activeIn = (kind: PlanKind) => db.getFirstSync<{ id: number }>('SELECT id FROM schedules WHERE kind = ? AND active = 1 LIMIT 1', kind)?.id ?? null;

    /**
     * The plan a logged day was run from. A day that names its block is matched exactly; one
     * that doesn't (older files) goes to this file's plan of that name, and where two blocks
     * share the name `planForDay` decides. A plan the file doesn't carry (a history-only export)
     * is looked for among the plans already here.
     */
    const planOfDay = (kind: PlanKind, name: string, schedule: string | undefined, done: string[]): number | null => {
      if (!name) return null;
      let candidates = filePlans[kind].filter((p) => p.name === key(name));
      if (schedule && candidates.some((p) => p.schedule === key(schedule))) candidates = candidates.filter((p) => p.schedule === key(schedule));
      if (candidates.length > 0) return planForDay(candidates, activeIn(kind), done);
      const table = PLAN_TABLE[kind];
      const row = schedule
        ? db.getFirstSync<{ id: number }>(
            `SELECT t.id FROM ${table} t JOIN schedules s ON s.id = t.schedule_id WHERE t.name = ? COLLATE NOCASE AND s.name = ? COLLATE NOCASE`,
            name,
            schedule,
          )
        : null;
      return (row ?? db.getFirstSync<{ id: number }>(`SELECT id FROM ${table} WHERE name = ? COLLATE NOCASE`, name))?.id ?? null;
    };

    const workoutIds = new Map<string, { id: number; templateId: number | null }>();
    const liftedOn = doneOn('workout_set');
    for (const r of by('workout')) {
      const existing = db.getFirstSync<{ id: number }>('SELECT id FROM workouts WHERE date = ?', r.date);
      if (existing) {
        summary.skipped++;
        continue;
      }
      const templateId = planOfDay('workout', r.parent, r.schedule, liftedOn.get(r.date) ?? []);
      const id = Number(
        db.runSync('INSERT INTO workouts (date, template_id, locked_at) VALUES (?, ?, ?)', r.date, templateId, templateId ? `${r.date}T12:00:00.000Z` : null)
          .lastInsertRowId,
      );
      workoutIds.set(r.date, { id, templateId });
      summary.days++;
    }
    const exerciseRowIds = new Map<string, number>();
    for (const r of by('workout_set')) {
      const workoutId = workoutIds.get(r.date)?.id;
      if (workoutId === undefined) continue; // the day was already there
      const rowKey = `${r.date}|${r.position}`;
      let weId = exerciseRowIds.get(rowKey);
      if (weId === undefined) {
        weId = Number(
          db.runSync(
            'INSERT INTO workout_exercises (workout_id, exercise_id, position, from_template, test_kind) VALUES (?, ?, ?, ?, ?)',
            workoutId,
            exerciseId(r.name, r.category || 'Back'),
            num(r.position),
            0,
            isTestKind(r.kind) ? r.kind : null,
          ).lastInsertRowId,
        );
        exerciseRowIds.set(rowKey, weId);
      }
      db.runSync(
        'INSERT INTO sets (workout_exercise_id, position, weight, reps, done, done_at) VALUES (?, ?, ?, ?, ?, ?)',
        weId,
        num(r.set_no),
        num(r.weight),
        num(r.reps),
        flag(r.done) ? 1 : 0,
        flag(r.done) ? `${r.date}T12:00:00.000Z` : null,
      );
      summary.sets++;
    }

    // Every day run from a template the file rebuilt (the new days, and any already here, whose
    // links went with the old rows) joins the template rows it was done for, the way locking a
    // day in links them, so progression sees those days as the template's runs.
    const rebuilt = filePlans.workout.map((p) => p.id);
    const runDays = rebuilt.length
      ? db.getAllSync<{ id: number; templateId: number }>(
          `SELECT id, template_id AS templateId FROM workouts WHERE template_id IN (${rebuilt.map(() => '?').join(', ')})`,
          ...rebuilt,
        )
      : [];
    for (const { id: workoutId, templateId } of runDays) {
      const rows = db.getAllSync<{ id: number; exercise_id: number }>(
        'SELECT id, exercise_id FROM template_exercises WHERE template_id = ? ORDER BY position',
        templateId,
      );
      const taken = new Set<number>();
      for (const we of db.getAllSync<{ id: number; exercise_id: number; test_kind: string | null }>(
        'SELECT id, exercise_id, test_kind FROM workout_exercises WHERE workout_id = ? ORDER BY position',
        workoutId,
      )) {
        const te = rows.find((row) => row.exercise_id === we.exercise_id && !taken.has(row.id));
        if (!te) {
          // Added on the day, or since taken out of the template: no row to point at any more.
          db.runSync('UPDATE workout_exercises SET template_exercise_id = NULL WHERE id = ?', we.id);
          continue;
        }
        taken.add(te.id);
        db.runSync('UPDATE workout_exercises SET template_exercise_id = ?, from_template = 1 WHERE id = ?', te.id, we.id);
        // A test's attempts are no run of the template's sets, so they aren't paired with them.
        if (we.test_kind !== null) continue;
        const targets = db.getAllSync<{ id: number }>('SELECT id FROM template_sets WHERE template_exercise_id = ? ORDER BY position', te.id);
        db.getAllSync<{ id: number }>('SELECT id FROM sets WHERE workout_exercise_id = ? ORDER BY position', we.id).forEach((set, i) => {
          if (targets[i]) db.runSync('UPDATE sets SET template_set_id = ? WHERE id = ?', targets[i].id, set.id);
        });
      }
    }

    // Where each template row had got to: newer files say, and for older ones it is read off
    // the history just joined up (see `progressedFromRuns` and `varietyFromRuns`).
    for (const row of fileRows.values()) {
      const runs = db
        .getAllSync<{ date: string }>(
          `SELECT DISTINCT w.date FROM workout_exercises we JOIN workouts w ON w.id = we.workout_id
            WHERE we.template_exercise_id = ? AND we.test_kind IS NULL ORDER BY w.date DESC`,
          row.id,
        )
        .map((r) => r.date);
      const progressedFrom = row.progressedFrom !== undefined ? row.progressedFrom || null : progressedFromRuns(runs);
      db.runSync('UPDATE template_exercises SET last_progressed_from = ? WHERE id = ?', progressedFrom, row.id);
      if (row.varietyEvery <= 0) continue;
      const varietyFrom =
        row.varietyFrom !== undefined && row.varietyFrom !== ''
          ? num(row.varietyFrom)
          : varietyFromRuns(
              db.getAllSync<{ date: string }>('SELECT date FROM workouts WHERE template_id = ? ORDER BY date', row.templateId).map((r) => r.date),
              new Set(runs),
            );
      db.runSync('UPDATE template_exercises SET variety_from = ? WHERE id = ?', varietyFrom, row.id);
    }

    // A template's newest run is only applied when the next one starts, so until then the
    // template would show that run's numbers rather than the next session's. Finishing that day,
    // as the Finish workout button does, applies it now. It's done for every template the file
    // rebuilt (a re-import resets their numbers too), when the day has something ticked (as the
    // button asks) and isn't one logged here today, which may still be under way.
    const today = todayKey();
    for (const plan of filePlans.workout) {
      const newest = db.getFirstSync<{ id: number; date: string }>('SELECT id, date FROM workouts WHERE template_id = ? ORDER BY date DESC LIMIT 1', plan.id);
      if (!newest || (newest.date >= today && workoutIds.get(newest.date)?.id !== newest.id)) continue;
      const ticked = db.getFirstSync(
        'SELECT 1 FROM sets s JOIN workout_exercises we ON we.id = s.workout_exercise_id WHERE we.workout_id = ? AND s.done = 1 LIMIT 1',
        newest.id,
      );
      if (ticked) toFinish.push(newest.date);
    }

    const stretchDayIds = new Map<string, number>();
    const stretchedOn = doneOn('stretch_log');
    for (const r of by('stretch_day')) {
      if (db.getFirstSync('SELECT 1 FROM stretch_sessions WHERE date = ?', r.date)) {
        summary.skipped++;
        continue;
      }
      const templateId = planOfDay('stretch', r.parent, r.schedule, stretchedOn.get(r.date) ?? []);
      stretchDayIds.set(
        r.date,
        Number(
          db.runSync('INSERT INTO stretch_sessions (date, template_id, locked_at) VALUES (?, ?, ?)', r.date, templateId, templateId ? `${r.date}T12:00:00.000Z` : null)
            .lastInsertRowId,
        ),
      );
      summary.days++;
    }
    for (const r of by('stretch_log')) {
      const sessionId = stretchDayIds.get(r.date);
      if (sessionId === undefined) continue;
      db.runSync(
        'INSERT INTO stretch_items (session_id, stretch_id, seconds, reps, position, done, from_template) VALUES (?, ?, ?, ?, ?, ?, ?)',
        sessionId,
        stretchId(r.name),
        num(r.seconds, 60),
        num(r.reps),
        num(r.position),
        flag(r.done) ? 1 : 0,
        1,
      );
    }

    const hiitDayIds = new Map<string, number>();
    const hiitOn = doneOn('hiit_log');
    for (const r of by('hiit_day')) {
      if (db.getFirstSync('SELECT 1 FROM hiit_sessions WHERE date = ?', r.date)) {
        summary.skipped++;
        continue;
      }
      const templateId = planOfDay('hiit', r.parent, r.schedule, hiitOn.get(r.date) ?? []);
      hiitDayIds.set(
        r.date,
        Number(
          db.runSync('INSERT INTO hiit_sessions (date, template_id, locked_at) VALUES (?, ?, ?)', r.date, templateId, templateId ? `${r.date}T12:00:00.000Z` : null)
            .lastInsertRowId,
        ),
      );
      summary.days++;
    }
    for (const r of by('hiit_log')) {
      const sessionId = hiitDayIds.get(r.date);
      if (sessionId === undefined) continue;
      db.runSync(
        'INSERT INTO hiit_items (session_id, name, kind, work_seconds, rest_seconds, rounds, rounds_done, position, done, from_template) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        sessionId,
        r.name,
        r.kind || 'interval',
        num(r.work, 30),
        num(r.rest),
        num(r.rounds, 1),
        num(r.rounds_done),
        num(r.position),
        flag(r.done) ? 1 : 0,
        1,
      );
    }
  });
  // Its own transaction each, so after the import's rather than inside it.
  for (const date of toFinish) finishWorkout(date);
  notify();
  return summary;
}
