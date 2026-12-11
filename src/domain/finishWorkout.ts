import { finishDay } from '../db/repo/finish';
import { getWorkout, getWorkoutExercises } from '../db/repo/workouts';
import { describeResult, testName, testResult } from './exerciseTest';
import { suggestedTemplateForDate } from './cycle';
import { addDays } from './dates';
import { describeSets } from './linkedHistory';
import { outcomesAfter } from './progression';

export type FinishSummary = {
  /** One line per exercise progression had something to say about ("Bench Press: +1 rep · 3 sets of 60 kg × 9"). */
  lines: string[];
  /** The template the cycle suggests next, if any. */
  next: string | null;
};

/**
 * "Finish workout": apply the day's progression now, so the templates already hold what the next
 * session of each will ask for. Safe to repeat: a second finish takes the first one back and
 * judges the day again, which is how a set ticked after finishing still counts.
 */
export function finishWorkout(date: string): FinishSummary | null {
  const workout = getWorkout(date);
  const templateId = workout?.templateId ?? null;
  if (!workout || templateId === null) return null;
  const results = finishDay(date, templateId, () => outcomesAfter(templateId, date));
  const lines = results
    .filter((r) => r.outcome.label)
    .map((r) => {
      const next = r.outcome.changes ? ` · ${describeSets(r.outcome.sets)}` : '';
      return `${r.exerciseName}: ${r.outcome.label}${next}`;
    });
  // Tests leave the templates alone; their results are what the day has to say about them.
  for (const ex of getWorkoutExercises(workout.id)) {
    if (!ex.testKind) continue;
    const result = testResult(ex.testKind, ex.sets);
    if (result) lines.push(`${ex.exerciseName}: ${testName(ex.testKind, ex.measure)} · ${describeResult(ex.testKind, result, ex.measure)}`);
  }
  return { lines, next: suggestedTemplateForDate(addDays(date, 1))?.name ?? null };
}
