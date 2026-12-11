import { getTemplate, getTemplateExercises, linkPartners, linkedRowInfo, type TemplateExercise } from '../db/repo/templates';
import { countRunsOfTemplate, getWorkoutExercises, lastWorkoutsForTemplateBefore, runsOfTemplateExercise } from '../db/repo/workouts';
import { mergeLinkedRuns, type LinkedSource } from './linkedHistory';
import { dueSwaps, type Swap } from '../db/repo/variety';
import { rotateForRun } from './ordering';
import { progressExercise, type Outcome, type Run } from './progressionCore';
import { addDays } from './dates';

export type PlannedSet = { templateSetId: number; weight: number; reps: number };

export type PlannedExercise = TemplateExercise & {
  planned: PlannedSet[];
  outcome: Outcome;
  /** Exercise variety: this slot changes exercise on this run (applied when the day locks in). */
  swap?: Swap;
  /** Badge text for the faded preview (null when nothing worth saying). */
  progressLabel: string | null;
  progressTone: Outcome['tone'];
};

/**
 * Work out what each exercise of a template should be today from its progression rule and the
 * template's recent runs, in the order the day should run them (rotated when the template is
 * auto-ordered). The rules themselves live in `progressionCore` (pure, unit-tested); this just
 * gathers the history for it.
 */
export function planTemplate(templateId: number, date: string): PlannedExercise[] {
  const planned = outcomesBefore(templateId, date);
  return withVariety(templateId, date, planned);
}

/**
 * Each exercise's outcome once a day's workout is counted: what finishing it writes to the
 * template so the next run already shows its numbers (see `finishWorkout`). Swaps are left to the
 * next lock-in, as before.
 */
export function outcomesAfter(templateId: number, date: string): PlannedExercise[] {
  return outcomesBefore(templateId, addDays(date, 1));
}

/** Every exercise of a template with the outcome of its runs strictly before `date`. */
function outcomesBefore(templateId: number, date: string): PlannedExercise[] {
  const runs = lastWorkoutsForTemplateBefore(templateId, date).map((w) => ({ ...w, exercises: getWorkoutExercises(w.id) }));

  return getTemplateExercises(templateId).map((te) => {
    const own: Run[] = [];
    for (const w of runs) {
      // A day the exercise was tested instead (1RM, max reps) is no run of it: progression neither
      // moves on nor counts a miss for it, as if it hadn't been on that day.
      const regular = w.exercises.filter((e) => e.testKind === null);
      // Prefer the exact template row; fall back to exercise identity for rows logged before v6.
      // Matched on the exercise too: after a swap the slot's old runs belong to the old exercise.
      const we =
        regular.find((e) => e.templateExerciseId === te.id && e.exerciseId === te.exerciseId) ??
        regular.find((e) => e.fromTemplate && e.templateExerciseId === null && e.exerciseId === te.exerciseId);
      if (we) own.push({ date: w.date, lockedAt: w.lockedAt, sets: we.sets.map((s) => ({ weight: s.weight, reps: s.reps, done: s.done, templateSetId: s.templateSetId })) });
    }
    // A linked exercise reads its partners' runs as well (they hold the same targets), so a good
    // bench on Push A moves Push B's bench too. Each row's runs count from when it joined.
    const partners: LinkedSource[] = linkPartners(te.id).map((id) => {
      const info = linkedRowInfo(id);
      return { runs: runsOfTemplateExercise(id, te.exerciseId, date), setIds: info.setIds, linkedAt: info.linkedAt };
    });
    const history = mergeLinkedRuns({ runs: own, setIds: te.sets.map((s) => s.id), linkedAt: te.linkedAt }, partners);
    const outcome = progressExercise(
      te.sets.map((s) => ({ id: s.id, weight: s.targetWeight, reps: s.targetReps, updatedAt: s.updatedAt })),
      {
        mode: te.progression,
        increment: te.increment,
        everyRuns: te.everyRuns,
        repMin: te.repMin,
        repMax: te.repMax,
        lastProgressedFrom: te.lastProgressedFrom,
      },
      history,
    );
    return {
      ...te,
      outcome,
      planned: outcome.sets.map((s) => ({ templateSetId: s.id, weight: s.weight, reps: s.reps })),
      progressLabel: outcome.label,
      progressTone: outcome.tone,
    };
  });
}

/** Exercise variety and auto order on top of the outcomes: the plan as the day will run it. */
function withVariety(templateId: number, date: string, planned: PlannedExercise[]): PlannedExercise[] {
  // Exercise variety: a slot due a swap shows (and on lock-in becomes) its new exercise.
  const swaps = dueSwaps(templateId, date, planned);
  const withSwaps = planned.map((pe): PlannedExercise => {
    const swap = swaps.get(pe.id);
    if (!swap) return pe;
    return {
      ...pe,
      exerciseId: swap.to.exerciseId,
      exerciseName: swap.to.name,
      category: swap.to.category,
      measure: swap.to.measure,
      repMin: swap.repMin,
      repMax: swap.repMax,
      swap,
      // A new exercise starts afresh; nothing of the old one's run is consumed or carried.
      outcome: { ...pe.outcome, changes: false, from: null },
      planned: pe.planned.map((s) => ({ ...s, weight: swap.weight, reps: swap.reps })),
      progressLabel: 'New',
      progressTone: 'up',
    };
  });
  return getTemplate(templateId)?.autoOrder ? rotateForRun(withSwaps, countRunsOfTemplate(templateId, date)) : withSwaps;
}
