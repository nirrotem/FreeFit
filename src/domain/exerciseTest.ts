/**
 * One-off strength tests: on a given day an exercise can be done as a test instead of its regular
 * sets, a 1RM (heaviest single) or a max-reps set (max time for a timed exercise). Pure,
 * unit-tested; the day's row carries the kind and its sets are the attempts (see the workouts repo).
 *
 * A test day is not a run as far as progression is concerned: the exercise's targets neither
 * move on nor count a miss because of it, and its regular sets come back on the next run.
 */
import type { Measure } from './measure';

export type TestKind = '1rm' | 'max';

export const TEST_KINDS: readonly TestKind[] = ['1rm', 'max'];

export function isTestKind(value: unknown): value is TestKind {
  return value === '1rm' || value === 'max';
}

/** A timed exercise has no 1RM: only "how long can you hold it" makes sense. */
export function testKindsFor(measure: Measure): TestKind[] {
  return measure === 'time' ? ['max'] : ['1rm', 'max'];
}

/** "1RM test", "Max reps test", "Max time test". */
export function testName(kind: TestKind, measure: Measure = 'reps'): string {
  if (kind === '1rm') return '1RM test';
  return measure === 'time' ? 'Max time test' : 'Max reps test';
}

type Attempt = { weight: number; reps: number; done: boolean };

export type TestResult = {
  /** The attempt the result is read from. */
  weight: number;
  reps: number;
  /** The number to compare tests by: kg for a 1RM (estimated when the best attempt was more than one rep), else reps or seconds. */
  value: number;
  /** True when a 1RM came from a set of more than one rep. */
  estimated: boolean;
};

const round = (n: number) => Math.round(n * 100) / 100;
const kg = (n: number) => `${round(n)} kg`;
// The same Epley estimate and m:ss as `progressStats` and `dates`, kept here so this file stands
// alone for the node tests (they load one file and can't follow extensionless imports).
const epley = (weight: number, reps: number) => (weight <= 0 || reps <= 0 ? 0 : round(weight * (1 + reps / 30)));
const clock = (seconds: number) => {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * What a test came to, from its ticked attempts (null until one is ticked). A 1RM is the heaviest
 * attempt done (more reps breaking a tie); one done for more than a rep is turned into a 1RM
 * estimate, so "100 kg × 3" still says something. Max reps is the most reps done (heavier
 * breaking a tie).
 */
export function testResult(kind: TestKind, attempts: Attempt[]): TestResult | null {
  const done = attempts.filter((a) => a.done && a.reps > 0);
  if (done.length === 0) return null;
  if (kind === '1rm') {
    const best = done.reduce((a, b) => (b.weight > a.weight || (b.weight === a.weight && b.reps > a.reps) ? b : a));
    const estimated = best.reps > 1 && best.weight > 0;
    return { weight: best.weight, reps: best.reps, value: estimated ? epley(best.weight, best.reps) : best.weight, estimated };
  }
  const best = done.reduce((a, b) => (b.reps > a.reps || (b.reps === a.reps && b.weight > a.weight) ? b : a));
  return { weight: best.weight, reps: best.reps, value: best.reps, estimated: false };
}

/** "110 kg", "≈ 116.7 kg (100 kg × 5)", "25 reps", "12 reps @ 20 kg", "1:45". */
export function describeResult(kind: TestKind, result: TestResult, measure: Measure = 'reps'): string {
  if (kind === '1rm') return result.estimated ? `≈ ${kg(result.value)} (${kg(result.weight)} × ${result.reps})` : kg(result.value);
  if (measure === 'time') return clock(result.reps);
  const reps = `${result.reps} rep${result.reps === 1 ? '' : 's'}`;
  return result.weight > 0 ? `${reps} @ ${kg(result.weight)}` : reps;
}

/**
 * Is `result` better than `previous`? For max reps only a test at the same weight compares
 * fairly; at another weight it isn't called either way.
 */
export function beats(kind: TestKind, result: TestResult, previous: TestResult): boolean | null {
  if (kind === 'max' && Math.abs(result.weight - previous.weight) > 0.001) return null;
  return result.value > previous.value + 0.001;
}

const roundDownTo = (n: number, step: number) => Math.floor(n / step + 1e-9) * step;

/**
 * The first attempt a test starts with, from the day's planned sets and the last test of the same
 * kind. A 1RM starts at the last 1RM, or (never tested) at what the heaviest planned set implies,
 * rounded down to a plate step; max reps at the last test's weight and reps, or the heaviest
 * planned set. Only a starting point: the attempt is edited like any set.
 */
export function firstAttempt(
  kind: TestKind,
  planned: { weight: number; reps: number }[],
  last: TestResult | null,
): { weight: number; reps: number } {
  const top = planned.reduce<{ weight: number; reps: number } | null>(
    (a, b) => (a === null || b.weight > a.weight || (b.weight === a.weight && b.reps > a.reps) ? b : a),
    null,
  ) ?? { weight: 0, reps: 10 };
  if (kind === '1rm') {
    if (last) return { weight: round(last.value), reps: 1 };
    const estimate = epley(top.weight, top.reps);
    return { weight: estimate > 0 ? Math.max(top.weight, roundDownTo(estimate, 2.5)) : top.weight, reps: 1 };
  }
  if (last) return { weight: last.weight, reps: last.reps };
  return { weight: top.weight, reps: top.reps };
}

/**
 * Which tests in a list are the best of their kind for their exercise (max reps: at that weight),
 * returned by `key`. Only marked where there is something to beat: a lone test isn't a "best".
 * A tie goes to the earlier test, which set the number first.
 */
export function bestTests<T extends { exerciseId: number; kind: TestKind; date: string; result: TestResult }>(
  tests: T[],
  key: (t: T) => number,
): Set<number> {
  const groups = new Map<string, T[]>();
  for (const t of tests) {
    const group = `${t.exerciseId}|${t.kind}|${t.kind === 'max' ? round(t.result.weight) : ''}`;
    groups.set(group, [...(groups.get(group) ?? []), t]);
  }
  const best = new Set<number>();
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const top = list.reduce((a, b) =>
      b.result.value > a.result.value + 0.001 || (Math.abs(b.result.value - a.result.value) <= 0.001 && b.date < a.date) ? b : a,
    );
    best.add(key(top));
  }
  return best;
}
