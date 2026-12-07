import { db } from '..';
import { notify } from '../live';
import { parseCsvRecords, toCsv } from '../../domain/csv';
import { activeScheduleId } from './schedules';
import { dissolveLoneLinks } from './templates';
import { measureFor } from '../../domain/measure';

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

function rowsToCsv(rows: Row[]): string {
  return toCsv([[...COLUMNS], ...rows.map((r) => COLUMNS.map((c) => s(r[c])))]);
}

// --- export -----------------------------------------------------------------------------

function templateRows(): Row[] {
  const rows: Row[] = [];

  for (const e of db.getAllSync<{ name: string; category: string; measure: string; rest_seconds: number | null }>(
    'SELECT name, category, measure, rest_seconds FROM exercises ORDER BY name',
  )) {
    // `rest` is the exercise's own rest between sets; empty = the timer's default.
    rows.push({ record: 'exercise', name: e.name, category: e.category, measure: e.measure, rest: e.rest_seconds });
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
      link_group: number | null;
    }>(
      `SELECT te.id, e.name, te.position, te.progression, te.increment, te.every_runs, te.rep_min, te.rep_max, te.superset_group, te.variety_every,
              te.link_group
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
      });
      for (const set of db.getAllSync<{ position: number; target_weight: number; target_reps: number }>(
        'SELECT position, target_weight, target_reps FROM template_sets WHERE template_exercise_id = ? ORDER BY position',
        ex.id,
      )) {
        rows.push({ record: 'template_set', parent: t.name, name: ex.name, position: ex.position, set_no: set.position, weight: set.target_weight, reps: set.target_reps });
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

  for (const setting of db.getAllSync<{ key: string; value: string }>("SELECT key, value FROM settings WHERE key <> 'seed_version'")) {
    rows.push({ record: 'setting', name: setting.key, value: setting.value });
  }
  return rows;
}

function historyRows(): Row[] {
  const rows: Row[] = [];

  for (const w of db.getAllSync<{ id: number; date: string; template: string | null }>(
    'SELECT w.id, w.date, t.name AS template FROM workouts w LEFT JOIN templates t ON t.id = w.template_id ORDER BY w.date',
  )) {
    rows.push({ record: 'workout', date: w.date, parent: w.template });
    for (const set of db.getAllSync<{ name: string; category: string; ex_pos: number; set_pos: number; weight: number; reps: number; done: number }>(
      `SELECT e.name, e.category, we.position AS ex_pos, s.position AS set_pos, s.weight, s.reps, s.done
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
      });
    }
  }

  for (const session of db.getAllSync<{ id: number; date: string; template: string | null }>(
    'SELECT s.id, s.date, t.name AS template FROM stretch_sessions s LEFT JOIN stretch_templates t ON t.id = s.template_id ORDER BY s.date',
  )) {
    rows.push({ record: 'stretch_day', date: session.date, parent: session.template });
    for (const item of db.getAllSync<{ name: string; seconds: number; reps: number; position: number; done: number }>(
      `SELECT s.name, i.seconds, i.reps, i.position, i.done FROM stretch_items i JOIN stretches s ON s.id = i.stretch_id
        WHERE i.session_id = ? ORDER BY i.position`,
      session.id,
    )) {
      rows.push({ record: 'stretch_log', date: session.date, name: item.name, seconds: item.seconds, reps: item.reps, position: item.position, done: bool(item.done) });
    }
  }

  for (const session of db.getAllSync<{ id: number; date: string; template: string | null }>(
    'SELECT s.id, s.date, t.name AS template FROM hiit_sessions s LEFT JOIN hiit_templates t ON t.id = s.template_id ORDER BY s.date',
  )) {
    rows.push({ record: 'hiit_day', date: session.date, parent: session.template });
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

/**
 * Read a backup back in. Anything already there keeps its place: templates and catalogue
 * entries are matched by name and refilled, and a logged day that already exists is left alone
 * rather than duplicated.
 */
export function importCsv(text: string): ImportSummary {
  const records = parseCsvRecords(text);
  const summary: ImportSummary = { templates: 0, routines: 0, days: 0, sets: 0, skipped: 0 };
  if (records.length === 0) return summary;

  const by = (record: string) => records.filter((r) => r.record === record);
  const exerciseId = (name: string, category = 'Back') =>
    idByName('exercises', name, () =>
      Number(db.runSync('INSERT INTO exercises (name, category, measure) VALUES (?, ?, ?)', name, category, measureFor(name, category)).lastInsertRowId),
    );
  const stretchId = (name: string) =>
    idByName('stretches', name, () => Number(db.runSync('INSERT INTO stretches (name, two_sided) VALUES (?, 0)', name).lastInsertRowId));

  db.withTransactionSync(() => {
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
      // Merges like everything else: a file without a rest (older, or on the default) leaves the exercise's own.
      const rest = num(r.rest, 0);
      if (rest > 0) db.runSync('UPDATE exercises SET rest_seconds = ? WHERE id = ?', Math.max(5, Math.round(rest)), id);
    }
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
    const scheduleFor = (kind: 'workout' | 'stretch' | 'hiit', name: string | undefined) => {
      if (name) {
        const row = db.getFirstSync<{ id: number }>('SELECT id FROM schedules WHERE kind = ? AND name = ? COLLATE NOCASE', kind, name);
        if (row) return row.id;
      }
      return activeScheduleId(kind);
    };

    /**
     * Find the plan a child row belongs to. When the row names its block, that pins it exactly.
     * When it doesn't (a file written before schedules existed) the name alone has to do, matched
     * across every block: assuming the active one would pile a whole file's children onto
     * whichever block happens to be in use, which is how they end up doubled on one and missing
     * from another.
     */
    const planFor = (table: string, kind: 'workout' | 'stretch' | 'hiit', name: string, schedule: string | undefined) =>
      schedule
        ? db.getFirstSync<{ id: number }>(`SELECT id FROM ${table} WHERE name = ? COLLATE NOCASE AND schedule_id = ?`, name, scheduleFor(kind, schedule))
        : db.getFirstSync<{ id: number }>(`SELECT id FROM ${table} WHERE name = ? COLLATE NOCASE`, name);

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
      summary.templates++;
    }
    // Link groups are numbered afresh: the file's numbers may already be in use here.
    const links = new Map<string, number>();
    const linkFor = (value: string | undefined) => {
      if (!value) return null;
      if (!links.has(value)) links.set(value, db.getFirstSync<{ n: number }>('SELECT COALESCE(MAX(link_group), 0) + 1 AS n FROM template_exercises')!.n);
      return links.get(value)!;
    };
    for (const r of by('template_exercise')) {
      const t = planFor('templates', 'workout', r.parent, r.schedule);
      if (!t) {
        summary.skipped++;
        continue;
      }
      db.runSync(
        `INSERT INTO template_exercises (template_id, exercise_id, position, progression, increment, every_runs, rep_min, rep_max, superset_group, variety_every, link_group)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        num(r.variety_every, 0),
        // Files from before linked exercises have no column: not linked.
        linkFor(r.link),
      );
    }
    dissolveLoneLinks();
    for (const r of by('template_set')) {
      const te = db.getFirstSync<{ id: number }>(
        `SELECT te.id FROM template_exercises te
           JOIN templates t ON t.id = te.template_id
           JOIN exercises e ON e.id = te.exercise_id
          WHERE t.name = ? COLLATE NOCASE AND e.name = ? COLLATE NOCASE AND te.position = ?`,
        r.parent,
        r.name,
        num(r.position),
      );
      if (!te) {
        summary.skipped++;
        continue;
      }
      db.runSync(
        'INSERT INTO template_sets (template_exercise_id, position, target_weight, target_reps) VALUES (?, ?, ?, ?)',
        te.id,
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
      summary.routines++;
    }
    for (const r of by('stretch_routine_item')) {
      const t = planFor('stretch_templates', 'stretch', r.parent, r.schedule);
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
      summary.routines++;
    }
    for (const r of by('hiit_routine_item')) {
      const t = planFor('hiit_templates', 'hiit', r.parent, r.schedule);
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
    }

    for (const r of by('setting')) {
      db.runSync('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', r.name, r.value);
    }

    // --- history: a day that is already logged is left exactly as it is
    const workoutIds = new Map<string, number>();
    for (const r of by('workout')) {
      const existing = db.getFirstSync<{ id: number }>('SELECT id FROM workouts WHERE date = ?', r.date);
      if (existing) {
        summary.skipped++;
        continue;
      }
      const template = r.parent ? db.getFirstSync<{ id: number }>('SELECT id FROM templates WHERE name = ? COLLATE NOCASE', r.parent) : null;
      const id = Number(
        db.runSync('INSERT INTO workouts (date, template_id, locked_at) VALUES (?, ?, ?)', r.date, template?.id ?? null, template ? `${r.date}T12:00:00.000Z` : null)
          .lastInsertRowId,
      );
      workoutIds.set(r.date, id);
      summary.days++;
    }
    const exerciseRowIds = new Map<string, number>();
    for (const r of by('workout_set')) {
      const workoutId = workoutIds.get(r.date);
      if (workoutId === undefined) continue; // the day was already there
      const key = `${r.date}|${r.position}`;
      let weId = exerciseRowIds.get(key);
      if (weId === undefined) {
        weId = Number(
          db.runSync(
            'INSERT INTO workout_exercises (workout_id, exercise_id, position, from_template) VALUES (?, ?, ?, ?)',
            workoutId,
            exerciseId(r.name, r.category || 'Back'),
            num(r.position),
            0,
          ).lastInsertRowId,
        );
        exerciseRowIds.set(key, weId);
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

    const stretchDayIds = new Map<string, number>();
    for (const r of by('stretch_day')) {
      if (db.getFirstSync('SELECT 1 FROM stretch_sessions WHERE date = ?', r.date)) {
        summary.skipped++;
        continue;
      }
      const template = r.parent ? db.getFirstSync<{ id: number }>('SELECT id FROM stretch_templates WHERE name = ? COLLATE NOCASE', r.parent) : null;
      stretchDayIds.set(
        r.date,
        Number(
          db.runSync('INSERT INTO stretch_sessions (date, template_id, locked_at) VALUES (?, ?, ?)', r.date, template?.id ?? null, template ? `${r.date}T12:00:00.000Z` : null)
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
    for (const r of by('hiit_day')) {
      if (db.getFirstSync('SELECT 1 FROM hiit_sessions WHERE date = ?', r.date)) {
        summary.skipped++;
        continue;
      }
      const template = r.parent ? db.getFirstSync<{ id: number }>('SELECT id FROM hiit_templates WHERE name = ? COLLATE NOCASE', r.parent) : null;
      hiitDayIds.set(
        r.date,
        Number(
          db.runSync('INSERT INTO hiit_sessions (date, template_id, locked_at) VALUES (?, ?, ?)', r.date, template?.id ?? null, template ? `${r.date}T12:00:00.000Z` : null)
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
  notify();
  return summary;
}
