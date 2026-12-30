import { db } from '..';
import { notify } from '../live';
import { getSetting, setSetting } from './settings';
import type { ImportedSummary } from '../../domain/intervals';
import { isActivitySport, isSport, type ActivitySport, type RunPoint, type Sport } from '../../domain/run';

/**
 * A finished run or ride as stored. The route is kept compact: [lat, lon, running ms, segment,
 * altitude]. Splits are per kilometre for both; a ride shows them in fives.
 */
export type Run = {
  id: number;
  sport: ActivitySport;
  date: string;
  startedAt: string;
  finishedAt: string;
  activeS: number;
  distanceM: number;
  ascentM: number;
  splits: number[];
  notes: string | null;
  /** 'intervals' for one imported from intervals.icu; null for one recorded on this phone. */
  source: 'intervals' | null;
  externalId: string | null;
  /** Its name and type there ("Morning Run", "Elliptical"); null for one recorded here. */
  name: string | null;
  activityType: string | null;
  avgHr: number | null;
  maxHr: number | null;
  /** As the watch counted them; null means estimate from distance and body weight. */
  calories: number | null;
  load: number | null;
  /** Seconds in each heart-rate zone, Z1 first (empty without a heart-rate strap or zones). */
  hrZones: number[];
  device: string | null;
};

export type RunWithRoute = Run & { route: RunPoint[]; hrSeries: [number, number][] };

type RunRow = Omit<Run, 'splits' | 'hrZones' | 'source'> & { splits: string; hrZones: string | null; source: string | null };
type RouteTuple = [number, number, number, number, number | null];

const COLUMNS = `id, sport, date, started_at AS startedAt, finished_at AS finishedAt, active_s AS activeS, distance_m AS distanceM,
  ascent_m AS ascentM, splits, notes, source, external_id AS externalId, name, activity_type AS activityType, avg_hr AS avgHr,
  max_hr AS maxHr, calories, training_load AS load, hr_zones AS hrZones, device`;

const parseSplits = (s: string): number[] => {
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v.filter((n) => typeof n === 'number') : [];
  } catch {
    return [];
  }
};

const toRun = (r: RunRow): Run => ({
  ...r,
  sport: isActivitySport(r.sport) ? r.sport : 'run',
  splits: parseSplits(r.splits),
  source: r.source === 'intervals' ? 'intervals' : null,
  hrZones: r.hrZones ? parseSplits(r.hrZones) : [],
});

const parseSeries = (s: string | null): [number, number][] => {
  if (!s) return [];
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v.filter((p): p is [number, number] => Array.isArray(p) && typeof p[0] === 'number' && typeof p[1] === 'number') : [];
  } catch {
    return [];
  }
};

export function encodeRoute(points: RunPoint[]): string {
  const tuples: RouteTuple[] = points.map((p) => [
    Math.round(p.lat * 1e6) / 1e6,
    Math.round(p.lon * 1e6) / 1e6,
    Math.round(p.a),
    p.seg,
    p.alt == null ? null : Math.round(p.alt * 10) / 10,
  ]);
  return JSON.stringify(tuples);
}

export function decodeRoute(route: string, startedAtMs = 0): RunPoint[] {
  try {
    const tuples = JSON.parse(route) as RouteTuple[];
    return tuples.map(([lat, lon, a, seg, alt]) => ({ lat, lon, a, seg, alt, t: startedAtMs + a }));
  } catch {
    return [];
  }
}

export function saveRun(run: {
  sport: Sport;
  date: string;
  startedAt: string;
  finishedAt: string;
  activeS: number;
  distanceM: number;
  ascentM: number;
  splits: number[];
  route: RunPoint[];
}): number {
  const id = Number(
    db.runSync(
      'INSERT INTO runs (sport, date, started_at, finished_at, active_s, distance_m, ascent_m, route, splits) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      run.sport,
      run.date,
      run.startedAt,
      run.finishedAt,
      Math.round(run.activeS),
      run.distanceM,
      run.ascentM,
      encodeRoute(run.route),
      JSON.stringify(run.splits),
    ).lastInsertRowId,
  );
  notify();
  return id;
}

export function getRun(id: number): RunWithRoute | null {
  const row = db.getFirstSync<RunRow & { route: string; hrSeries: string | null }>(`SELECT ${COLUMNS}, route, hr_series AS hrSeries FROM runs WHERE id = ?`, id);
  if (!row) return null;
  const { route, hrSeries, ...rest } = row;
  return { ...toRun(rest), route: decodeRoute(route, Date.parse(row.startedAt)), hrSeries: parseSeries(hrSeries) };
}

/** The day's cardio: runs, rides and the rest, but not yoga (see `yogaOn`). */
export function runsOn(date: string): Run[] {
  return db.getAllSync<RunRow>(`SELECT ${COLUMNS} FROM runs WHERE date = ? AND sport <> 'yoga' ORDER BY started_at`, date).map(toRun);
}

/** The day's yoga, imported from the watch. */
export function yogaOn(date: string): Run[] {
  return db.getAllSync<RunRow>(`SELECT ${COLUMNS} FROM runs WHERE date = ? AND sport = 'yoga' ORDER BY started_at`, date).map(toRun);
}

/** Newest first; one sport, or all the cardio there is. */
export function listRuns(sport?: ActivitySport, limit = 500): Run[] {
  const where = sport ? 'WHERE sport = ?' : "WHERE sport <> 'yoga'";
  return db.getAllSync<RunRow>(`SELECT ${COLUMNS} FROM runs ${where} ORDER BY started_at DESC LIMIT ?`, ...(sport ? [sport, limit] : [limit])).map(toRun);
}

export function runDatesBetween(from: string, to: string): Set<string> {
  return new Set(db.getAllSync<{ date: string }>('SELECT DISTINCT date FROM runs WHERE date BETWEEN ? AND ?', from, to).map((r) => r.date));
}

export function deleteRun(id: number) {
  // An import deleted here stays deleted: the next sync would otherwise bring it straight back.
  const ext = db.getFirstSync<{ id: string | null }>("SELECT external_id AS id FROM runs WHERE id = ? AND source = 'intervals'", id)?.id;
  if (ext) db.runSync('INSERT OR IGNORE INTO run_imports_skipped (external_id) VALUES (?)', ext);
  db.runSync('DELETE FROM runs WHERE id = ?', id);
  notify();
}

// --- imported from intervals.icu ------------------------------------------------------------

/** Ids already here (or deleted here on purpose), so a sync only fetches the streams of new ones. */
export function knownImports(): { have: Set<string>; skipped: Set<string> } {
  const have = db.getAllSync<{ id: string }>("SELECT external_id AS id FROM runs WHERE source = 'intervals' AND external_id IS NOT NULL").map((r) => r.id);
  const skipped = db.getAllSync<{ id: string }>('SELECT external_id AS id FROM run_imports_skipped').map((r) => r.id);
  return { have: new Set(have), skipped: new Set(skipped) };
}

/**
 * Write one imported activity: a new row with its route, splits and heart-rate trace, or, for
 * one already here, its summary refreshed (renamed or retyped on intervals.icu since). Doesn't
 * notify: a sync writes many and notifies once.
 */
export function upsertImportedRun(s: ImportedSummary, extra?: { route: RunPoint[]; splits: number[]; hrSeries: [number, number][] }) {
  const existing = db.getFirstSync<{ id: number }>("SELECT id FROM runs WHERE source = 'intervals' AND external_id = ?", s.externalId);
  const summary = [
    s.sport,
    s.date,
    s.startedAt,
    s.finishedAt,
    Math.round(s.activeS),
    s.distanceM,
    s.ascentM,
    s.name,
    s.activityType,
    s.avgHr,
    s.maxHr,
    s.calories,
    s.load,
    JSON.stringify(s.hrZones),
    s.device,
  ] as const;
  if (existing) {
    db.runSync(
      `UPDATE runs SET sport = ?, date = ?, started_at = ?, finished_at = ?, active_s = ?, distance_m = ?, ascent_m = ?, name = ?, activity_type = ?,
         avg_hr = ?, max_hr = ?, calories = ?, training_load = ?, hr_zones = ?, device = ? WHERE id = ?`,
      ...summary,
      existing.id,
    );
    if (extra) db.runSync('UPDATE runs SET route = ?, splits = ?, hr_series = ? WHERE id = ?', encodeRoute(extra.route), JSON.stringify(extra.splits), JSON.stringify(extra.hrSeries), existing.id);
    return;
  }
  db.runSync(
    `INSERT INTO runs (sport, date, started_at, finished_at, active_s, distance_m, ascent_m, name, activity_type, avg_hr, max_hr, calories,
       training_load, hr_zones, device, route, splits, hr_series, source, external_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'intervals', ?)`,
    ...summary,
    encodeRoute(extra?.route ?? []),
    JSON.stringify(extra?.splits ?? []),
    JSON.stringify(extra?.hrSeries ?? []),
    s.externalId,
  );
}

export function importedCount(): number {
  return db.getFirstSync<{ n: number }>("SELECT COUNT(*) AS n FROM runs WHERE source = 'intervals'")?.n ?? 0;
}

/** Everything imported goes, for disconnecting with a clean slate. */
export function deleteImportedRuns() {
  db.runSync("DELETE FROM runs WHERE source = 'intervals'");
  notify();
}

/** Whether there is any cardio that is neither a run nor a ride, which earns History its third tab. */
export const hasOtherCardio = () => (db.getFirstSync<{ n: number }>("SELECT COUNT(*) AS n FROM runs WHERE sport = 'cardio'")?.n ?? 0) > 0;

/** The fastest a whole kilometre has been run in any run (not ride), in seconds (null before the first). */
export function bestKmSeconds(): number | null {
  let best: number | null = null;
  for (const r of db.getAllSync<{ splits: string }>("SELECT splits FROM runs WHERE sport = 'run'")) {
    for (const s of parseSplits(r.splits)) if (s > 0 && (best === null || s < best)) best = s;
  }
  return best;
}

// --- the run in progress ------------------------------------------------------------------

/** The clock of a run in progress (its fixes are in run_live_points). */
export type LiveRunState = {
  /** Missing in a run started before rides existed: a run. */
  sport?: Sport;
  status: 'running' | 'paused';
  /** Wall clock when the run was started, ms. */
  startedAt: number;
  /** Running time banked before the current stretch, ms. */
  bankedMs: number;
  /** When the current running stretch began (null while paused), ms. */
  resumedAt: number | null;
  seg: number;
  /** Kilometres already announced (for a ride, the last five it was read out at). */
  announcedKm: number;
};

const LIVE_KEY = 'run_live';

export function loadLiveRun(): { state: LiveRunState; points: RunPoint[] } | null {
  const raw = getSetting(LIVE_KEY);
  if (!raw) return null;
  try {
    const state = JSON.parse(raw) as LiveRunState;
    const points = db.getAllSync<RunPoint>('SELECT lat, lon, t, a, seg, alt, acc FROM run_live_points ORDER BY id');
    return { state, points };
  } catch {
    return null;
  }
}

export function saveLiveState(state: LiveRunState | null) {
  if (state) setSetting(LIVE_KEY, JSON.stringify(state));
  else {
    db.runSync('DELETE FROM settings WHERE key = ?', LIVE_KEY);
    db.runSync('DELETE FROM run_live_points');
    notify();
  }
}

export function appendLivePoints(points: RunPoint[]) {
  if (points.length === 0) return;
  db.withTransactionSync(() => {
    for (const p of points) {
      db.runSync('INSERT INTO run_live_points (lat, lon, t, a, seg, alt, acc) VALUES (?, ?, ?, ?, ?, ?, ?)', p.lat, p.lon, p.t, p.a, p.seg, p.alt ?? null, p.acc ?? null);
    }
  });
}

/** The sport last started, which the Cardio tab's card offers first. */
export function lastSport(): Sport {
  const s = getSetting('last_sport');
  return isSport(s) ? s : 'run';
}

export const setLastSport = (sport: Sport) => setSetting('last_sport', sport);

/** Body weight from setup, for a calorie estimate. */
export function bodyWeightKg(): number | null {
  const n = Number(getSetting('body_weight_kg'));
  return Number.isFinite(n) && n > 0 ? n : null;
}
