/**
 * Pure progressive-overload rules: no database access, so it can be unit-tested with node.
 * `planTemplate` (progression.ts) loads the data and hands it in.
 */

/**
 * 'auto' = double progression (reps up to the top of the range, then weight); 'linear' = weight
 * only (+increment kg on each step, reps stay where they are); 'none' = targets only change by hand.
 */
export type Mode = 'auto' | 'linear' | 'none';

export type TargetSet = {
  id: number;
  weight: number;
  reps: number;
  /** ISO time the user last edited this target by hand (null if never). */
  updatedAt: string | null;
};

export type PerformedSet = {
  weight: number;
  reps: number;
  done: boolean;
  /** Template set this was materialised from (rows logged before v9 have none → paired by position). */
  templateSetId?: number | null;
};

/** One past run of the template for this exercise, newest first when passed in a list. */
export type Run = {
  date: string;
  /** ISO time the day was locked in. */
  lockedAt: string | null;
  sets: PerformedSet[];
};

export type ExerciseRule = {
  mode: Mode;
  /** kg added when the whole range is reached. */
  increment: number;
  /** A step lands after this many successful runs (1 = every run). */
  everyRuns: number;
  repMin: number | null;
  repMax: number | null;
  lastProgressedFrom: string | null;
};

export type OutcomeKind = 'none' | 'applied' | 'skipped' | 'repeat' | 'rep' | 'weight' | 'deload-weight' | 'deload-reps' | 'hold';

export type Outcome = {
  kind: OutcomeKind;
  sets: { id: number; weight: number; reps: number }[];
  /** Effective range used (auto only). */
  range: { repMin: number; repMax: number } | null;
  /** Short label for the badge; null when nothing is worth showing. */
  label: string | null;
  tone: 'up' | 'down' | 'muted';
  /** Date of the run that this outcome consumes (to store as lastProgressedFrom), if any. */
  from: string | null;
  /** True when the template's targets should be rewritten with `sets`. */
  changes: boolean;
};

export const DELOAD_AFTER_FAILS = 3;
/** Increment ≥ this share of the load → deload by reps instead of weight. */
const HEAVY_INCREMENT_SHARE = 0.08;

const round = (n: number) => Math.round(n * 100) / 100;
const fmtKg = (n: number) => `${round(n)} kg`;

/** More weight than prescribed, for at least one rep: a step up taken by choice, whatever the reps. */
const wentHeavier = (target: TargetSet, done: PerformedSet) => done.weight > target.weight + 0.001 && done.reps > 0;

/**
 * Ticked and at least the prescribed weight and reps (auto's strict gate), or ticked heavier than
 * prescribed (a step up the lifter chose; see `setTargets`). A set that wasn't in the run doesn't pass.
 */
function setPassed(target: TargetSet, done: PerformedSet | undefined): boolean {
  if (!done) return false;
  if (done.done && wentHeavier(target, done)) return true;
  return done.done && done.reps >= target.reps && done.weight >= target.weight - 0.001;
}

/** What a passed set's next step builds on: what was done, or (for a heavier set) exactly what was done. */
function baseFor(target: TargetSet, done: PerformedSet | undefined): { id: number; weight: number; reps: number } {
  if (!done) return { id: target.id, weight: target.weight, reps: target.reps };
  if (wentHeavier(target, done)) return { id: target.id, weight: done.weight, reps: done.reps };
  return { id: target.id, weight: Math.max(target.weight, done.weight), reps: Math.max(target.reps, done.reps) };
}

/** The performed set matching a target: by template-set id when logged with one, else by position. */
function performedFor(run: Run, target: TargetSet, index: number): PerformedSet | undefined {
  const byId = run.sets.find((s) => s.templateSetId === target.id);
  if (byId) return byId;
  if (run.sets.some((s) => s.templateSetId != null)) return undefined; // logged with ids, this set wasn't there
  return run.sets[index];
}

/** True when any target was edited by hand after the run: it can't be judged against today's numbers. */
function superseded(run: Run, targets: TargetSet[]): boolean {
  return targets.some((t) => !!t.updatedAt && !!run.lockedAt && t.updatedAt > run.lockedAt);
}

/** Runs the rule hasn't consumed yet and that still describe the current targets, newest first. */
function fresh(runs: Run[], targets: TargetSet[], lastProgressedFrom: string | null): Run[] {
  return runs.filter((r) => (lastProgressedFrom === null || r.date > lastProgressedFrom) && !superseded(r, targets));
}

function unchanged(targets: TargetSet[], kind: OutcomeKind, label: string | null, tone: Outcome['tone']): Outcome {
  return { kind, sets: targets.map(({ id, weight, reps }) => ({ id, weight, reps })), range: null, label, tone, from: null, changes: false };
}

/**
 * Decide next targets for one exercise from its rule and its past runs (newest first).
 * All modes only ever react to runs newer than `lastProgressedFrom`, so a run is consumed once.
 */
export function progressExercise(targets: TargetSet[], rule: ExerciseRule, runs: Run[]): Outcome {
  if (rule.mode === 'none' || targets.length === 0) return unchanged(targets, 'none', null, 'muted');

  const usable = fresh(runs, targets, rule.lastProgressedFrom);
  if (usable.length === 0) {
    // Never run, the newest run already produced the current targets, or the targets were edited since.
    const consumed = runs.length > 0 && rule.lastProgressedFrom !== null && runs[0].date <= rule.lastProgressedFrom;
    return unchanged(targets, consumed ? 'applied' : 'none', null, 'muted');
  }
  const previous = usable[0];
  const linear = rule.mode === 'linear';

  // --- auto: double progression -------------------------------------------------------------
  const baseMin = rule.repMin ?? 8;
  const baseMax = rule.repMax ?? 12;
  // A target the user edited above the stored range widens it rather than fighting it. (Only hand
  // edits count: carried-forward overshoot from a run must not stretch the range permanently.)
  const repMax = Math.max(baseMax, ...targets.filter((t) => t.updatedAt).map((t) => t.reps));
  const repMin = Math.min(baseMin, repMax);
  // Weight-only has no rep range: the reps are whatever the targets say.
  const range = linear ? null : { repMin, repMax };

  const ticked = previous.sets.filter((s) => s.done).length;
  if (ticked === 0) return { ...unchanged(targets, 'skipped', null, 'muted'), range };

  const runPassed = (run: Run) => targets.every((t, i) => setPassed(t, performedFor(run, t, i)));
  const passed = runPassed(previous);
  const every = Math.max(1, Math.round(rule.everyRuns));
  const bodyweightTargets = targets.every((t) => t.weight === 0);
  if (!passed) {
    // Count consecutive genuine failures (something ticked, but short) since the last change.
    let fails = 0;
    for (const run of usable) {
      const attempted = run.sets.some((s) => s.done);
      if (!attempted) continue; // skipped runs neither count nor break the streak
      if (runPassed(run)) break;
      fails++;
    }
    if (fails >= DELOAD_AFTER_FAILS) {
      const load = Math.max(...targets.map((t) => t.weight));
      // Weight-only keeps the reps fixed, so its step back is always a weight step (while there is
      // weight to take off); double progression takes a rep instead when a kg step is a big share.
      const byWeight = !bodyweightTargets && load > 0 && (linear || rule.increment / load < HEAVY_INCREMENT_SHARE);
      const sets = byWeight
        ? targets.map((t) => ({ id: t.id, weight: round(Math.max(0, t.weight - rule.increment)), reps: t.reps }))
        : targets.map((t) => ({ id: t.id, weight: t.weight, reps: Math.max(1, t.reps - 1) }));
      return {
        kind: byWeight ? 'deload-weight' : 'deload-reps',
        sets,
        range,
        label: byWeight ? `−${fmtKg(rule.increment)} deload` : '−1 rep deload',
        tone: 'down',
        from: previous.date,
        changes: true,
      };
    }
    // A set that fell short (the day's red cross) holds the target where it is rather than moving it.
    return { ...unchanged(targets, 'repeat', fails > 1 ? `same target · ${fails} misses` : 'same target', 'muted'), range };
  }

  // Enough good runs? A step can be set to land every second, third… run; runs that fell short
  // in between neither count nor reset it. Nothing is consumed while waiting, so the count is
  // simply re-derived from history on every re-plan.
  const successes = usable.filter(runPassed).length;
  if (successes < every) {
    return { ...unchanged(targets, 'hold', `${successes}/${every} runs`, 'muted'), range };
  }

  // Success: base each set on what was actually done (≥ target). Hand edits newer than the run
  // never reach here: such runs are filtered out as superseded.
  const base = targets.map((t, i) => baseFor(t, performedFor(previous, t, i)));
  // Bodyweight is judged on what was lifted: a 0 kg target done with a 5 kg belt is a weighted lift.
  const bodyweight = base.every((b) => b.weight === 0);

  // --- linear: weight only ------------------------------------------------------------------
  // Every step adds the kg step to each set and leaves the reps exactly where the targets have them
  // (or where a heavier set, chosen on the day, left them).
  if (linear) {
    if (rule.increment <= 0) return { ...unchanged(targets, 'hold', null, 'muted'), range, from: previous.date };
    const repsFor = (t: TargetSet, i: number) => {
      const done = performedFor(previous, t, i);
      return done && wentHeavier(t, done) ? done.reps : t.reps;
    };
    return {
      kind: 'weight',
      sets: base.map((b, i) => ({ id: b.id, weight: round(b.weight + rule.increment), reps: repsFor(targets[i], i) })),
      range,
      label: `+${fmtKg(rule.increment)}`,
      tone: 'up',
      from: previous.date,
      changes: true,
    };
  }

  const allAtMax = base.every((b) => b.reps >= repMax);
  if (!allAtMax) {
    return {
      kind: 'rep',
      sets: base.map((b) => ({ ...b, reps: b.reps >= repMax ? b.reps : b.reps + 1 })),
      range,
      label: '+1 rep',
      tone: 'up',
      from: previous.date,
      changes: true,
    };
  }
  if (bodyweight) {
    return { ...unchanged(targets, 'hold', 'at max · add weight?', 'muted'), range, from: previous.date, changes: false };
  }
  return {
    kind: 'weight',
    sets: base.map((b) => ({ ...b, weight: round(b.weight + rule.increment), reps: repMin })),
    range,
    label: `+${fmtKg(rule.increment)} · ${repMin} reps`,
    tone: 'up',
    from: previous.date,
    changes: true,
  };
}

/** Human sentence for the weight-only rule. */
export function describeLinear(rule: { increment: number; everyRuns: number }): string {
  const every = Math.max(1, Math.round(rule.everyRuns));
  const when = every === 1 ? 'each good run' : `every ${every} good runs`;
  return `+${round(rule.increment)} kg ${when}, same reps.`;
}

/** The one-line summary of whichever rule is on (null when progression is off). */
export function describeRule(
  mode: Mode,
  rule: { increment: number; everyRuns: number; repMin: number | null; repMax: number | null },
  bodyweight: boolean,
): string | null {
  if (mode === 'linear') return describeLinear(rule);
  if (mode === 'auto') return describeAuto(rule, bodyweight);
  return null;
}

/** Human sentence for the picker, computed from the current rule and targets. */
export function describeAuto(
  rule: { increment: number; everyRuns: number; repMin: number | null; repMax: number | null },
  bodyweight: boolean,
): string {
  const min = rule.repMin ?? 8;
  const max = rule.repMax ?? 12;
  const every = Math.max(1, Math.round(rule.everyRuns));
  const when = every === 1 ? 'each good run' : `every ${every} good runs`;
  if (bodyweight) return `+1 rep ${when}, holding at ${max}: add weight to keep going.`;
  return `+1 rep ${when} until every set hits ${max}, then +${round(rule.increment)} kg and back to ${min}.`;
}
