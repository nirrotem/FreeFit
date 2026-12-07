import { db } from '..';
import { notify } from '../live';
import { applyOutcome, syncLinked } from './templates';

/**
 * Finishing a workout: progression is applied the moment the day is done instead of at the
 * template's next lock-in, so the templates already show the next session's numbers.
 *
 * What a finish changed is kept (in the settings table, one entry per day) so it can be taken
 * back: finishing again after an edit re-judges the day from scratch, and un-ticking the whole
 * day puts the templates back. A row is only put back while it still holds exactly what the
 * finish wrote: a hand edit, a beaten set or a later run's progression since then wins.
 */

type Numbers = { id: number; weight: number; reps: number };

/** One template exercise as a finish found it and left it. */
type FinishedRow = { id: number; from: string; lastProgressedFrom: string | null; before: Numbers[]; after: Numbers[] };
type Snapshot = { templateId: number; at: string; rows: FinishedRow[] };

/** An exercise's outcome as `finishDay` applies it (a `PlannedExercise` fits). */
export type FinishOutcome = {
  id: number;
  lastProgressedFrom: string | null;
  sets: { id: number; targetWeight: number; targetReps: number }[];
  outcome: { from: string | null; changes: boolean; sets: Numbers[] };
};

const KEY_PREFIX = 'finished:';
const keyFor = (date: string) => `${KEY_PREFIX}${date}`;
/** Old entries can no longer be put back once the template has moved on; a couple of months is plenty. */
const KEEP_DAYS = 60;

function read(date: string): Snapshot | null {
  const raw = db.getFirstSync<{ value: string }>('SELECT value FROM settings WHERE key = ?', keyFor(date))?.value;
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Snapshot;
  } catch {
    return null;
  }
}

/** True once a day's workout has been finished (and not taken back since). */
export function isFinished(date: string): boolean {
  return read(date) !== null;
}

const targetsOf = (templateExerciseId: number) =>
  db.getAllSync<Numbers>(
    'SELECT id, target_weight AS weight, target_reps AS reps FROM template_sets WHERE template_exercise_id = ? ORDER BY position',
    templateExerciseId,
  );

const sameNumbers = (a: Numbers[], b: Numbers[]) =>
  a.length === b.length && a.every((x, i) => x.id === b[i].id && Math.abs(x.weight - b[i].weight) < 0.001 && x.reps === b[i].reps);

/** Put back what a finish changed (where nothing has moved it since) and forget it. Inside the caller's transaction. */
export function restoreFinish(date: string) {
  const snap = read(date);
  if (!snap) return;
  for (const row of snap.rows) {
    const current = db.getFirstSync<{ last: string | null }>('SELECT last_progressed_from AS last FROM template_exercises WHERE id = ?', row.id);
    if (!current || current.last !== row.from || !sameNumbers(targetsOf(row.id), row.after)) continue;
    for (const s of row.before) db.runSync('UPDATE template_sets SET target_weight = ?, target_reps = ? WHERE id = ?', s.weight, s.reps, s.id);
    db.runSync('UPDATE template_exercises SET last_progressed_from = ? WHERE id = ?', row.lastProgressedFrom, row.id);
    syncLinked(row.id);
  }
  db.runSync('DELETE FROM settings WHERE key = ?', keyFor(date));
}

/**
 * Finish a day: take back any earlier finish of it, work out every exercise's outcome with the
 * day counted (`compute`, run after the take-back so it sees the templates as they were), and
 * write the ones that consume a run, exactly as a lock-in would. Returns what `compute` found.
 */
export function finishDay<T extends FinishOutcome>(date: string, templateId: number, compute: () => T[]): T[] {
  let results: T[] = [];
  db.withTransactionSync(() => {
    restoreFinish(date);
    results = compute();
    const rows: FinishedRow[] = [];
    for (const r of results) {
      if (!r.outcome.from) continue;
      const before = r.sets.map((s) => ({ id: s.id, weight: s.targetWeight, reps: s.targetReps }));
      const written = r.outcome.changes ? r.outcome.sets.map(({ id, weight, reps }) => ({ id, weight, reps })) : null;
      applyOutcome(r.id, written, r.outcome.from);
      rows.push({ id: r.id, from: r.outcome.from, lastProgressedFrom: r.lastProgressedFrom, before, after: written ?? before });
    }
    const snap: Snapshot = { templateId, at: new Date().toISOString(), rows };
    db.runSync(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      keyFor(date),
      JSON.stringify(snap),
    );
    // Forget finishes too old to take back.
    const cutoff = new Date(Date.now() - KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
    db.runSync('DELETE FROM settings WHERE key LIKE ? AND key < ?', `${KEY_PREFIX}%`, keyFor(cutoff));
  });
  notify();
  return results;
}
