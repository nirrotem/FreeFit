/**
 * How a logged set compares with the target it was materialised from. Pure, unit-tested.
 *
 * Beating a target is taken at face value: the template is moved up to what you actually did, so
 * next time starts from there. Going heavier counts as beating it even with fewer reps: choosing
 * a bigger weight and doing what you can with it is a step up, and the next workouts build from
 * there. Falling short is not: the set is marked instead (a red cross on the day), the template
 * keeps its target and progression leaves that exercise alone.
 */

export type Target = { weight: number; reps: number } | null;
export type Performed = { weight: number; reps: number };

export type SetStatus = 'ad-hoc' | 'below' | 'met' | 'beaten';

/** Weights are stored as floats; treat anything within a gram as equal. */
const EPS = 0.001;

export function compareToTarget(performed: Performed, target: Target): SetStatus {
  if (!target) return 'ad-hoc';
  // Heavier, for at least one rep: a deliberate step up, whatever the reps.
  if (heavier(performed, target)) return 'beaten';
  if (performed.weight < target.weight - EPS || performed.reps < target.reps) return 'below';
  if (performed.weight > target.weight + EPS || performed.reps > target.reps) return 'beaten';
  return 'met';
}

/** More weight than the target, for at least one rep. */
export const heavier = (performed: Performed, target: Performed) => performed.weight > target.weight + EPS && performed.reps > 0;

/** True when the set should show the "this one doesn't count" cross. */
export const isBelowTarget = (performed: Performed, target: Target) => compareToTarget(performed, target) === 'below';

/** The new template target after a set was logged, or null when nothing should move. */
export function pushedTarget(performed: Performed, target: Target): Performed | null {
  return compareToTarget(performed, target) === 'beaten' ? { weight: performed.weight, reps: performed.reps } : null;
}

const same = (a: Performed, b: Performed) => Math.abs(a.weight - b.weight) < EPS && a.reps === b.reps;

/**
 * What an edit to a logged set does to its template set. A stepper writes every value it passes
 * through, so a push has to be undoable: one tap too many and back again must leave the template
 * where it was, not stuck on the overshoot.
 *
 * `prior` is what the template said before this set first pushed it. The set only still owns
 * the template while the template holds exactly the set's previous numbers (`before`): a hand
 * edit or a later run's progression moves it, and from then on the set stops steering it.
 *
 * Returns the target to write (null leaves the template alone) and the `prior` to keep.
 */
export function syncTarget(performed: Performed, before: Performed, live: Target, prior: Target): { write: Performed | null; prior: Target } {
  if (!live) return { write: null, prior: null };
  const owned = prior && same(live, before) ? prior : null;
  const base = owned ?? live;
  if (compareToTarget(performed, base) === 'beaten') return { write: { weight: performed.weight, reps: performed.reps }, prior: base };
  return { write: owned, prior: null };
}
