import { db } from '..';
import { inferProfile } from '../../domain/exerciseProfile';
import { musclesFor } from '../../domain/muscles';
import {
  alternativesFor,
  dueForVariety,
  equipmentFor,
  repRangeFor,
  swapWeight,
  type Equipment,
  type VarietyExercise,
} from '../../domain/planner';
import { getSetting } from './settings';
import type { TemplateExercise } from './templates';

/** The exercise a slot changes to, with where its targets start. */
export type Swap = {
  from: string;
  to: { exerciseId: number; name: string; category: string; measure: 'reps' | 'time' };
  weight: number;
  reps: number;
  repMin: number | null;
  repMax: number | null;
};

const catalogue = () => db.getAllSync<VarietyExercise & { id: number }>("SELECT id, name, category, measure FROM exercises WHERE category <> 'Cardio'");

/** Kit the user has: what they told setup, else whatever their plans already use. */
function ownedEquipment(): Equipment[] {
  try {
    const stored = JSON.parse(getSetting('equipment') ?? 'null');
    if (Array.isArray(stored) && stored.length > 0) return stored as Equipment[];
  } catch {}
  const names = db.getAllSync<{ name: string }>(
    `SELECT DISTINCT e.name FROM template_exercises te JOIN exercises e ON e.id = te.exercise_id
       JOIN templates t ON t.id = te.template_id
      WHERE t.schedule_id = (SELECT id FROM schedules WHERE kind = 'workout' AND active = 1)`,
  );
  return [...new Set(names.map((n) => equipmentFor(n.name)))];
}

/** Every exercise already in the active plan: a swap must bring in something new. */
function inPlan(): Set<string> {
  return new Set(
    db
      .getAllSync<{ name: string }>(
        `SELECT DISTINCT e.name FROM template_exercises te JOIN exercises e ON e.id = te.exercise_id
           JOIN templates t ON t.id = te.template_id
          WHERE t.schedule_id = (SELECT id FROM schedules WHERE kind = 'workout' AND active = 1)`,
      )
      .map((r) => r.name),
  );
}

function known(): Set<string> {
  return new Set(
    db
      .getAllSync<{ name: string }>(
        'SELECT DISTINCT e.name FROM sets s JOIN workout_exercises we ON we.id = s.workout_exercise_id JOIN exercises e ON e.id = we.exercise_id WHERE s.done = 1',
      )
      .map((r) => r.name),
  );
}

function lastWeight(exerciseId: number): number | null {
  return (
    db.getFirstSync<{ weight: number }>(
      `SELECT s.weight FROM sets s JOIN workout_exercises we ON we.id = s.workout_exercise_id JOIN workouts w ON w.id = we.workout_id
        WHERE we.exercise_id = ? AND s.done = 1 AND we.test_kind IS NULL ORDER BY w.date DESC, s.weight DESC LIMIT 1`,
      exerciseId,
    )?.weight ?? null
  );
}

function bodyKg(): number | null {
  const n = Number(getSetting('body_weight_kg'));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** The swap from one exercise (loaded up to `heaviest`) to another. */
function swapTo(fromName: string, heaviest: number, option: VarietyExercise & { id: number }): Swap {
  const weight = swapWeight({ name: fromName, weight: heaviest }, { name: option.name, lastWeight: lastWeight(option.id) }, bodyKg());
  // Unloaded work gets the planner's bodyweight range (12-20, 4-8 for the hard ones); anything
  // loaded, the range inferred for the movement.
  const profile = inferProfile(option.name, option.category);
  const [repMin, repMax] = weight === 0 ? repRangeFor(option.name, 'muscle', 0) : [profile.repMin, profile.repMax];
  return {
    from: fromName,
    to: { exerciseId: option.id, name: option.name, category: option.category, measure: option.measure ?? 'reps' },
    weight,
    reps: repMin,
    repMin,
    repMax,
  };
}

/** Close variations of one exercise, for a manual "swap for a similar one". */
export function alternativesForSlot(te: Pick<TemplateExercise, 'exerciseName' | 'category' | 'measure'>, limit = 5) {
  const all = catalogue();
  return alternativesFor({ name: te.exerciseName, category: te.category, measure: te.measure }, all, {
    owned: ownedEquipment(),
    exclude: inPlan(),
    known: known(),
    primaryOf: (n, c) => musclesFor(n, c).primary,
  })
    .slice(0, limit)
    .map((alt) => all.find((e) => e.name === alt.name)!);
}

/** A swap the user picked, from an exercise loaded up to `heaviest`. */
export function manualSwap(fromName: string, heaviest: number, exerciseId: number): Swap | null {
  const option = catalogue().find((e) => e.id === exerciseId);
  return option ? swapTo(fromName, heaviest, option) : null;
}

/** The date a swapped slot's progression starts after: its template's latest run so far. */
export function lastRunOf(templateId: number): string | null {
  return db.getFirstSync<{ date: string | null }>('SELECT MAX(date) AS date FROM workouts WHERE template_id = ?', templateId)?.date ?? null;
}

/**
 * The swaps due on a template's next run, keyed by template-exercise id. Nothing is written:
 * the day previews them, and locking the day in applies them (see `lockInTemplate`).
 */
export function dueSwaps(templateId: number, date: string, exercises: TemplateExercise[]): Map<number, Swap> {
  const out = new Map<number, Swap>();
  if (!exercises.some((te) => te.varietyEvery > 0)) return out;
  const runs = db.getFirstSync<{ n: number }>('SELECT COUNT(*) AS n FROM workouts WHERE template_id = ? AND date < ?', templateId, date)!.n;
  const slots = exercises.map((te) => ({ te, name: te.exerciseName, category: te.category, measure: te.measure, every: te.varietyEvery, from: te.varietyFrom }));
  const chosen = dueForVariety(slots, runs);
  if (chosen.length === 0) return out;
  const all = catalogue();
  const exclude = inPlan();
  const ctx = { owned: ownedEquipment(), known: known(), primaryOf: (n: string, c: string) => musclesFor(n, c).primary };
  for (const slot of chosen) {
    const options = alternativesFor(slot, all, { ...ctx, exclude, offset: Math.floor(runs / slot.every) + slot.te.id });
    const pick = options[0];
    if (!pick) continue;
    exclude.add(pick.name);
    const heaviest = Math.max(0, ...slot.te.sets.map((s) => s.targetWeight));
    out.set(slot.te.id, swapTo(slot.te.exerciseName, heaviest, all.find((e) => e.name === pick.name)!));
  }
  return out;
}
