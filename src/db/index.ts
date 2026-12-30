import * as SQLite from 'expo-sqlite';
import { CATEGORIES, CATEGORY_COLORS, type Category } from '../domain/categories';
import { anchorRange, inferProfile } from '../domain/exerciseProfile';
import { HIIT_CATEGORIES, HIIT_CATEGORY_COLORS } from '../domain/hiitCategories';
import { measureFor } from '../domain/measure';
import { rotatable } from '../domain/planner';
import { STRETCH_AREAS, STRETCH_AREA_COLORS } from '../domain/stretchAreas';
import { seedAll } from './seed';

export const db = SQLite.openDatabaseSync('workout.db');

// --- helpers so every step can be re-run safely against a database in any earlier state -----

function hasColumn(table: string, column: string): boolean {
  return db.getAllSync<{ name: string }>(`PRAGMA table_info(${table})`).some((c) => c.name === column);
}

function addColumn(table: string, column: string, decl: string) {
  if (!hasColumn(table, column)) db.execSync(`ALTER TABLE ${table} ADD COLUMN ${column} ${decl}`);
}

/**
 * Each entry runs once, in order, tracked via PRAGMA user_version. Append; never edit a shipped
 * step. Steps are written to be idempotent so a database that already has a column or table
 * (e.g. from a dev build) is brought forward without errors.
 */
const MIGRATIONS: (() => void)[] = [
  // v1: exercises, templates, workouts
  () =>
    db.execSync(`
      CREATE TABLE IF NOT EXISTS exercises (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        category TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS templates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        position INTEGER NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS template_exercises (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        template_id INTEGER NOT NULL REFERENCES templates(id) ON DELETE CASCADE,
        exercise_id INTEGER NOT NULL REFERENCES exercises(id) ON DELETE CASCADE,
        position INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS template_sets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        template_exercise_id INTEGER NOT NULL REFERENCES template_exercises(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        target_reps INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS workouts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        date TEXT NOT NULL UNIQUE,
        template_id INTEGER REFERENCES templates(id) ON DELETE SET NULL,
        locked_at TEXT
      );
      CREATE TABLE IF NOT EXISTS workout_exercises (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        workout_id INTEGER NOT NULL REFERENCES workouts(id) ON DELETE CASCADE,
        exercise_id INTEGER NOT NULL REFERENCES exercises(id) ON DELETE CASCADE,
        position INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        workout_exercise_id INTEGER NOT NULL REFERENCES workout_exercises(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        weight REAL NOT NULL DEFAULT 0,
        reps INTEGER NOT NULL DEFAULT 0,
        done INTEGER NOT NULL DEFAULT 0,
        done_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_workouts_date ON workouts(date);
      CREATE INDEX IF NOT EXISTS idx_workout_exercises_exercise ON workout_exercises(exercise_id);
      CREATE INDEX IF NOT EXISTS idx_sets_workout_exercise ON sets(workout_exercise_id);
    `),

  // v2: template weights + progression, settings, stretch routines (name-based items)
  () => {
    addColumn('template_sets', 'target_weight', 'REAL NOT NULL DEFAULT 0');
    addColumn('template_exercises', 'progression', "TEXT NOT NULL DEFAULT 'weight'");
    addColumn('template_exercises', 'increment', 'REAL NOT NULL DEFAULT 2.5');
    addColumn('template_exercises', 'last_progressed_from', 'TEXT');
    db.execSync(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS stretch_templates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        position INTEGER NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS stretch_template_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        template_id INTEGER NOT NULL REFERENCES stretch_templates(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        seconds INTEGER NOT NULL,
        position INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS stretch_sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        date TEXT NOT NULL UNIQUE,
        template_id INTEGER REFERENCES stretch_templates(id) ON DELETE SET NULL,
        locked_at TEXT
      );
      CREATE TABLE IF NOT EXISTS stretch_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id INTEGER NOT NULL REFERENCES stretch_sessions(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        seconds INTEGER NOT NULL,
        position INTEGER NOT NULL,
        done INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_stretch_sessions_date ON stretch_sessions(date);
    `);
  },

  // v3: remember which logged rows came from a template so un-locking can remove just those
  () => {
    addColumn('workout_exercises', 'from_template', 'INTEGER NOT NULL DEFAULT 0');
    addColumn('stretch_items', 'from_template', 'INTEGER NOT NULL DEFAULT 0');
  },

  // v4: stretch catalogue: items reference a `stretches` row instead of carrying a free-text name
  () => {
    db.execSync(`
      CREATE TABLE IF NOT EXISTS stretches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        two_sided INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);
    // Rebuild each item table with a stretch_id column, creating catalogue entries for any names
    // already in use so existing routines and logged days survive.
    const rebuild = (table: string, parentCol: string, parentRef: string, extra: string) => {
      if (hasColumn(table, 'stretch_id')) return;
      db.execSync(`
        INSERT INTO stretches (name)
          SELECT DISTINCT name FROM ${table}
           WHERE name NOT IN (SELECT name FROM stretches);
        CREATE TABLE ${table}_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          ${parentCol} INTEGER NOT NULL REFERENCES ${parentRef}(id) ON DELETE CASCADE,
          stretch_id INTEGER NOT NULL REFERENCES stretches(id) ON DELETE CASCADE,
          seconds INTEGER NOT NULL,
          position INTEGER NOT NULL${extra}
        );
        INSERT INTO ${table}_new (id, ${parentCol}, stretch_id, seconds, position${extra ? ', done, from_template' : ''})
          SELECT i.id, i.${parentCol}, s.id, i.seconds, i.position${extra ? ', i.done, i.from_template' : ''}
            FROM ${table} i JOIN stretches s ON s.name = i.name;
        DROP TABLE ${table};
        ALTER TABLE ${table}_new RENAME TO ${table};
      `);
    };
    rebuild('stretch_template_items', 'template_id', 'stretch_templates', '');
    rebuild('stretch_items', 'session_id', 'stretch_sessions', ',\n          done INTEGER NOT NULL DEFAULT 0,\n          from_template INTEGER NOT NULL DEFAULT 0');
    db.execSync('CREATE INDEX IF NOT EXISTS idx_stretch_items_stretch ON stretch_items(stretch_id)');
  },

  // v5: remember that the first side of a two-sided stretch is done, so stopping mid-second-side keeps it
  () => addColumn('stretch_items', 'side_done', 'INTEGER NOT NULL DEFAULT 0'),

  // v6: auto progression: per-exercise rep range
  () => {
    addColumn('template_exercises', 'rep_min', 'INTEGER');
    addColumn('template_exercises', 'rep_max', 'INTEGER');
  },

  // v7: hand-edit timestamps on targets, a link from logged exercises back to their template
  // row (robust pairing), and conversion of the seed-default manual modes to auto.
  () => {
    addColumn('template_sets', 'updated_at', 'TEXT');
    addColumn('workout_exercises', 'template_exercise_id', 'INTEGER');
    // 'weight'/'reps' were only ever the seed defaults, not choices: move them to auto with a
    // range fitted around the current targets so nothing jumps on the first run. 'none' stays.
    const rows = db.getAllSync<{ id: number; name: string; category: Category; progression: string }>(
      `SELECT te.id, e.name, e.category, te.progression
         FROM template_exercises te JOIN exercises e ON e.id = te.exercise_id
        WHERE te.progression IN ('weight', 'reps') AND te.rep_min IS NULL`,
    );
    for (const r of rows) {
      const reps = db.getAllSync<{ target_reps: number }>('SELECT target_reps FROM template_sets WHERE template_exercise_id = ?', r.id);
      const range = anchorRange(inferProfile(r.name, r.category), reps.map((x) => x.target_reps));
      db.runSync('UPDATE template_exercises SET progression = ?, rep_min = ?, rep_max = ? WHERE id = ?', 'auto', range.repMin, range.repMax, r.id);
    }
  },

  // v8: HIIT: interval/steady cardio blocks in routines and logged days
  () =>
    db.execSync(`
      CREATE TABLE IF NOT EXISTS hiit_templates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        position INTEGER NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS hiit_template_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        template_id INTEGER NOT NULL REFERENCES hiit_templates(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'interval',
        work_seconds INTEGER NOT NULL,
        rest_seconds INTEGER NOT NULL DEFAULT 0,
        rounds INTEGER NOT NULL DEFAULT 1,
        position INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS hiit_sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        date TEXT NOT NULL UNIQUE,
        template_id INTEGER REFERENCES hiit_templates(id) ON DELETE SET NULL,
        locked_at TEXT
      );
      CREATE TABLE IF NOT EXISTS hiit_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id INTEGER NOT NULL REFERENCES hiit_sessions(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'interval',
        work_seconds INTEGER NOT NULL,
        rest_seconds INTEGER NOT NULL DEFAULT 0,
        rounds INTEGER NOT NULL DEFAULT 1,
        position INTEGER NOT NULL,
        done INTEGER NOT NULL DEFAULT 0,
        rounds_done INTEGER NOT NULL DEFAULT 0,
        from_template INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_hiit_sessions_date ON hiit_sessions(date);
    `),

  // v9: link logged sets to the template set they came from, so progression pairs them exactly
  () => addColumn('sets', 'template_set_id', 'INTEGER'),

  // v10: auto-ordered templates; supersets (exercises sharing a superset_group run back to back)
  () => {
    addColumn('templates', 'auto_order', 'INTEGER NOT NULL DEFAULT 0');
    addColumn('template_exercises', 'superset_group', 'INTEGER');
    addColumn('workout_exercises', 'superset_group', 'INTEGER');
  },

  // v11: the fixed '+weight' / '+1 rep' modes become one 'custom' mode: kg step (increment),
  // rep step and how many fully ticked runs it takes
  () => {
    addColumn('template_exercises', 'rep_step', 'INTEGER NOT NULL DEFAULT 0');
    addColumn('template_exercises', 'every_runs', 'INTEGER NOT NULL DEFAULT 1');
    db.runSync("UPDATE template_exercises SET progression = 'custom', rep_step = 0 WHERE progression = 'weight'");
    db.runSync("UPDATE template_exercises SET progression = 'custom', rep_step = 1, increment = 0 WHERE progression = 'reps'");
  },

  // v12: stretches organised by body part with a default hold; a HIIT exercise catalogue
  () => {
    addColumn('stretches', 'area', "TEXT NOT NULL DEFAULT 'Full Body'");
    addColumn('stretches', 'default_seconds', 'INTEGER NOT NULL DEFAULT 60');
    db.execSync(`
      CREATE TABLE IF NOT EXISTS hiit_exercises (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'Machine',
        kind TEXT NOT NULL DEFAULT 'interval',
        work_seconds INTEGER NOT NULL DEFAULT 30,
        rest_seconds INTEGER NOT NULL DEFAULT 30,
        rounds INTEGER NOT NULL DEFAULT 8,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);
  },

  // v13: categories become data (one table for strength categories, stretch body parts and
  // HIIT groups) so the user can add their own; seeded with the built-in lists and colours
  () => {
    db.execSync(`
      CREATE TABLE IF NOT EXISTS categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        color TEXT NOT NULL,
        position INTEGER NOT NULL,
        UNIQUE (kind, name)
      );
    `);
    const seed = (kind: string, names: readonly string[], colors: Record<string, string>) =>
      names.forEach((name, i) => db.runSync('INSERT OR IGNORE INTO categories (kind, name, color, position) VALUES (?, ?, ?, ?)', kind, name, colors[name], i));
    seed('exercise', CATEGORIES, CATEGORY_COLORS);
    seed('stretch', STRETCH_AREAS, STRETCH_AREA_COLORS);
    seed('hiit', HIIT_CATEGORIES, HIIT_CATEGORY_COLORS);
    // Anything already filed under a name outside the defaults keeps working as its own category.
    for (const [kind, table, column] of [
      ['exercise', 'exercises', 'category'],
      ['stretch', 'stretches', 'area'],
      ['hiit', 'hiit_exercises', 'category'],
    ] as const) {
      const extra = db.getAllSync<{ name: string }>(
        `SELECT DISTINCT ${column} AS name FROM ${table} WHERE ${column} NOT IN (SELECT name FROM categories WHERE kind = ?)`,
        kind,
      );
      extra.forEach((r, i) => db.runSync('INSERT OR IGNORE INTO categories (kind, name, color, position) VALUES (?, ?, ?, ?)', kind, r.name, '#8E8E93', 100 + i));
    }
  },

  // v14: a day can be pointed at a chosen template before anything is ticked, overriding the cycle
  () =>
    db.execSync(`
      CREATE TABLE IF NOT EXISTS day_plans (
        date TEXT PRIMARY KEY,
        template_id INTEGER NOT NULL REFERENCES templates(id) ON DELETE CASCADE
      );
    `),

  // v15: 'custom' folds back into 'auto', which now carries the runs-per-step itself
  () => {
    db.runSync("UPDATE template_exercises SET progression = 'auto' WHERE progression = 'custom'");
    const rows = db.getAllSync<{ id: number; name: string; category: Category }>(
      `SELECT te.id, e.name, e.category
         FROM template_exercises te JOIN exercises e ON e.id = te.exercise_id
        WHERE te.progression = 'auto' AND te.rep_min IS NULL`,
    );
    for (const r of rows) {
      const reps = db.getAllSync<{ target_reps: number }>('SELECT target_reps FROM template_sets WHERE template_exercise_id = ?', r.id);
      const range = anchorRange(inferProfile(r.name, r.category), reps.map((x) => x.target_reps));
      db.runSync('UPDATE template_exercises SET rep_min = ?, rep_max = ? WHERE id = ?', range.repMin, range.repMax, r.id);
    }
    // A converted rule with no weight step would never move; give it the profile's.
    const zero = db.getAllSync<{ id: number; name: string; category: Category }>(
      `SELECT te.id, e.name, e.category FROM template_exercises te JOIN exercises e ON e.id = te.exercise_id WHERE te.increment <= 0`,
    );
    for (const r of zero) db.runSync('UPDATE template_exercises SET increment = ? WHERE id = ?', inferProfile(r.name, r.category).increment, r.id);
  },

  // v16: a stretch item can be counted in reps ("tap when done") instead of held for a time
  () => {
    addColumn('stretch_items', 'reps', 'INTEGER NOT NULL DEFAULT 0');
    addColumn('stretch_template_items', 'reps', 'INTEGER NOT NULL DEFAULT 0');
    addColumn('stretches', 'default_reps', 'INTEGER NOT NULL DEFAULT 0');
  },

  // v17: routines built before v16 still hold the Hamstring Flex for time; it is counted (30 a
  // side), with a minute of holding each side alongside it
  () => {
    const flex = db.getFirstSync<{ id: number }>("SELECT id FROM stretches WHERE name = 'Hamstring Flex' COLLATE NOCASE");
    if (!flex) return;
    db.runSync('UPDATE stretch_template_items SET reps = 30 WHERE stretch_id = ? AND reps = 0', flex.id);
    const hold = db.getFirstSync<{ id: number }>("SELECT id FROM stretches WHERE name = 'Lying Hamstring Stretch' COLLATE NOCASE");
    if (!hold) return;
    const rows = db.getAllSync<{ template_id: number; position: number }>(
      `SELECT template_id, position FROM stretch_template_items i
        WHERE stretch_id = ?
          AND NOT EXISTS (SELECT 1 FROM stretch_template_items h WHERE h.template_id = i.template_id AND h.stretch_id = ?)`,
      flex.id,
      hold.id,
    );
    for (const r of rows) {
      db.runSync('UPDATE stretch_template_items SET position = position + 1 WHERE template_id = ? AND position > ?', r.template_id, r.position);
      db.runSync(
        'INSERT INTO stretch_template_items (template_id, stretch_id, seconds, reps, position) VALUES (?, ?, ?, 0, ?)',
        r.template_id,
        hold.id,
        120,
        r.position + 1,
      );
    }
  },

  // v18: a day can be pointed at a chosen routine on every tab, not just strength, so the
  // plan is keyed by (date, kind). No foreign key: the template it names lives in one of three
  // tables, and a deleted one simply stops matching.
  () => {
    db.execSync(`
      CREATE TABLE IF NOT EXISTS day_plans_v18 (
        date TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'workout',
        template_id INTEGER NOT NULL,
        PRIMARY KEY (date, kind)
      );
      INSERT OR IGNORE INTO day_plans_v18 (date, kind, template_id) SELECT date, 'workout', template_id FROM day_plans;
      DROP TABLE day_plans;
      ALTER TABLE day_plans_v18 RENAME TO day_plans;
    `);
  },

  // v19: stretch and HIIT day items remember the routine item they came from, so edits on the
  // day can keep the routine in step the way strength already does
  () => {
    addColumn('stretch_items', 'template_item_id', 'INTEGER');
    addColumn('hiit_items', 'template_item_id', 'INTEGER');
  },

  // v20: schedules. A training block is a named set of plans for one tab, and only the active
  // one's plans are listed or suggested, so a generated plan can arrive as a new block instead
  // of piling onto the old one. Everything that already exists moves into a starter block so
  // nothing changes for anyone upgrading.
  () => {
    db.execSync(`
      CREATE TABLE IF NOT EXISTS schedules (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        position INTEGER NOT NULL,
        active INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_schedules_kind ON schedules(kind, position);
    `);
    for (const [table, kind] of [
      ['templates', 'workout'],
      ['stretch_templates', 'stretch'],
      ['hiit_templates', 'hiit'],
    ] as const) {
      addColumn(table, 'schedule_id', 'INTEGER');
      const existing = db.getFirstSync<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)!.n;
      if (existing === 0) continue;
      const id = Number(
        db.runSync('INSERT INTO schedules (kind, name, position, active) VALUES (?, ?, 0, 1)', kind, 'My plan').lastInsertRowId,
      );
      db.runSync(`UPDATE ${table} SET schedule_id = ? WHERE schedule_id IS NULL`, id);
    }
  },

  // v21: a logged set remembers the template target it pushed up from, so stepping back down
  // undoes the push instead of leaving the template stuck on an overshoot (see `syncTarget`)
  () => {
    addColumn('sets', 'prior_target_weight', 'REAL');
    addColumn('sets', 'prior_target_reps', 'INTEGER');
  },

  // v22: exercises are counted or timed. A timed one keeps seconds where a counted one keeps
  // reps. Cardio and holds become timed; cardio logged as small "rep" counts before this was
  // almost certainly minutes, so those numbers are converted. Timed exercises don't take part
  // in rep-based progression.
  () => {
    addColumn('exercises', 'measure', "TEXT NOT NULL DEFAULT 'reps'");
    const timed = db
      .getAllSync<{ id: number; name: string; category: string }>('SELECT id, name, category FROM exercises')
      .filter((e) => measureFor(e.name, e.category) === 'time');
    for (const e of timed) {
      db.runSync("UPDATE exercises SET measure = 'time' WHERE id = ?", e.id);
      db.runSync("UPDATE template_exercises SET progression = 'none' WHERE exercise_id = ?", e.id);
      if (e.category !== 'Cardio') continue;
      db.runSync(
        `UPDATE template_sets SET target_reps = target_reps * 60
          WHERE target_reps BETWEEN 1 AND 180 AND template_exercise_id IN (SELECT id FROM template_exercises WHERE exercise_id = ?)`,
        e.id,
      );
      db.runSync(
        `UPDATE sets SET reps = reps * 60
          WHERE reps BETWEEN 1 AND 180 AND workout_exercise_id IN (SELECT id FROM workout_exercises WHERE exercise_id = ?)`,
        e.id,
      );
    }
  },

  // v23: runs recorded with GPS. A finished run keeps its route and splits as JSON; a run in
  // progress writes every fix to run_live_points as it arrives, so a run survives the app being
  // closed or killed mid-way (its clock lives in the 'run_live' setting).
  () => {
    db.execSync(`
      CREATE TABLE IF NOT EXISTS runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        date TEXT NOT NULL,
        started_at TEXT NOT NULL,
        finished_at TEXT NOT NULL,
        active_s INTEGER NOT NULL,
        distance_m REAL NOT NULL,
        ascent_m REAL NOT NULL DEFAULT 0,
        route TEXT NOT NULL,
        splits TEXT NOT NULL,
        notes TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_runs_date ON runs(date);
      CREATE TABLE IF NOT EXISTS run_live_points (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        lat REAL NOT NULL,
        lon REAL NOT NULL,
        t INTEGER NOT NULL,
        a INTEGER NOT NULL,
        seg INTEGER NOT NULL,
        alt REAL,
        acc REAL
      );
    `);
  },

  // v24: exercise variety. A template can rotate its accessories every few runs
  // (variety_every, 0 = off; variety_from = the run count at the last rotation). An exercise
  // can be pinned so it never rotates, remembers when it joined (since) and what it replaced.
  () => {
    addColumn('templates', 'variety_every', 'INTEGER NOT NULL DEFAULT 0');
    addColumn('templates', 'variety_from', 'INTEGER NOT NULL DEFAULT 0');
    addColumn('template_exercises', 'pinned', 'INTEGER NOT NULL DEFAULT 0');
    addColumn('template_exercises', 'since', 'TEXT');
    addColumn('template_exercises', 'swapped_from', 'TEXT');
  },

  // v25: rides. A ride is recorded exactly like a run, so it lives in the same table; `sport`
  // says which ('run' | 'ride'), and every run before this was a run.
  () => {
    addColumn('runs', 'sport', "TEXT NOT NULL DEFAULT 'run'");
  },

  // v26: exercise variety is set per exercise, not per template. Each template exercise has its
  // own interval (variety_every, 0 = off) and the run count it counts from (variety_from).
  // Templates that had it on hand their setting to the exercises it used to rotate (not the
  // main lifts, not timed holds, not ones kept with "Keep"), so nothing changes in practice.
  () => {
    addColumn('template_exercises', 'variety_every', 'INTEGER NOT NULL DEFAULT 0');
    addColumn('template_exercises', 'variety_from', 'INTEGER NOT NULL DEFAULT 0');
    const templates = db.getAllSync<{ id: number; every: number; from: number }>(
      'SELECT id, variety_every AS every, variety_from AS "from" FROM templates WHERE variety_every > 0',
    );
    for (const t of templates) {
      const rows = db.getAllSync<{ id: number; name: string; category: string; measure: 'reps' | 'time'; pinned: number }>(
        `SELECT te.id, e.name, e.category, e.measure, te.pinned FROM template_exercises te JOIN exercises e ON e.id = te.exercise_id
          WHERE te.template_id = ? ORDER BY te.position`,
        t.id,
      );
      for (const r of rotatable(rows.map((r) => ({ ...r, pinned: r.pinned === 1 })))) {
        db.runSync('UPDATE template_exercises SET variety_every = ?, variety_from = ? WHERE id = ?', t.every, t.from, r.id);
      }
    }
    db.runSync('UPDATE templates SET variety_every = 0');
  },

  // v27: an exercise can have its own rest between sets (seconds). Null = the rest timer's
  // default, which is what every exercise had before. Retired by v30 (rest is per template row).
  () => addColumn('exercises', 'rest_seconds', 'INTEGER'),

  // v28: linked exercises. The same exercise in two (or more) templates can share one set of
  // targets and one progression rule: rows with the same link_group are kept identical and each
  // one's runs count for all of them. linked_at is when a row took over the group's numbers;
  // its own runs before then were judged against other targets, so they no longer count.
  () => {
    addColumn('template_exercises', 'link_group', 'INTEGER');
    addColumn('template_exercises', 'linked_at', 'TEXT');
  },

  // v29: cardio imported from intervals.icu lives in `runs` too, so history, the calendar, the
  // streak and Friends count it without knowing. `source` is 'intervals' for those (null for one
  // recorded here) and `external_id` its id there, unique so a re-sync updates rather than
  // duplicates. Other cardio (a walk, the elliptical) is sport 'cardio' with its own type in
  // `activity_type`. The heart rate comes with it: average, max, time in each zone (JSON
  // seconds) and a trace for the chart (JSON [seconds, bpm]). An import deleted in the app is
  // remembered in run_imports_skipped so the next sync doesn't bring it back.
  () => {
    addColumn('runs', 'source', 'TEXT');
    addColumn('runs', 'external_id', 'TEXT');
    addColumn('runs', 'name', 'TEXT');
    addColumn('runs', 'activity_type', 'TEXT');
    addColumn('runs', 'avg_hr', 'REAL');
    addColumn('runs', 'max_hr', 'REAL');
    addColumn('runs', 'calories', 'REAL');
    addColumn('runs', 'training_load', 'REAL');
    addColumn('runs', 'hr_zones', 'TEXT');
    addColumn('runs', 'hr_series', 'TEXT');
    addColumn('runs', 'device', 'TEXT');
    db.execSync(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_runs_external ON runs(external_id) WHERE external_id IS NOT NULL;
      CREATE TABLE IF NOT EXISTS run_imports_skipped (external_id TEXT PRIMARY KEY);
    `);
  },

  // v30: rest between sets belongs to an exercise's place in a template, not to the exercise
  // everywhere: the same lift on a heavy day and a volume day wants different rests. Each
  // template row starts from what its exercise had (v27); the catalogue column is retired.
  () => {
    addColumn('template_exercises', 'rest_seconds', 'INTEGER');
    if (hasColumn('exercises', 'rest_seconds')) {
      db.execSync(`
        UPDATE template_exercises
           SET rest_seconds = (SELECT e.rest_seconds FROM exercises e WHERE e.id = template_exercises.exercise_id)
         WHERE rest_seconds IS NULL;
        UPDATE exercises SET rest_seconds = NULL;
      `);
    }
  },

  // v31: one-off strength tests. On a day, an exercise can be done as a test instead of its
  // regular sets: '1rm' (heaviest single) or 'max' (most reps, or longest time). The row's sets
  // are the attempts; progression skips the row, so the test neither moves nor holds the targets.
  () => addColumn('workout_exercises', 'test_kind', 'TEXT'),

  // v32: yoga from intervals.icu is imported now (sport 'yoga'); before this it was passed over.
  // Forgetting when the last sync was makes the next one list the whole chosen range again, so
  // yoga already done comes in too. Only activities that aren't here yet fetch their streams.
  () => db.execSync("DELETE FROM settings WHERE key = 'intervals_synced_at'"),
];

export function migrate() {
  db.execSync('PRAGMA journal_mode = WAL;');
  const current = db.getFirstSync<{ user_version: number }>('PRAGMA user_version')!.user_version;
  // Table rebuilds need foreign keys off so the DROP doesn't cascade into child rows.
  db.execSync('PRAGMA foreign_keys = OFF;');
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.withTransactionSync(() => {
      MIGRATIONS[v]();
      db.execSync(`PRAGMA user_version = ${v + 1}`);
    });
  }
  db.execSync('PRAGMA foreign_keys = ON;');
  seedAll(db);
}
