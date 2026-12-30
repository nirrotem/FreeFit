/**
 * How a day's exercises are grouped and ordered. Pure helpers, unit-tested (`npm test`).
 *
 * Supersets: exercises that share a `supersetGroup` are done back to back, with a shorter rest,
 * so the screens draw them inside one bracket and ticks inside one start the superset rest.
 *
 * Which rest a tick starts also depends on whether it finished the exercise (or superset): the
 * last set is followed by the walk to the next exercise, which needs less rest. How long it runs
 * is `restSecondsFor`: an exercise's rest in its template, where it has one, beats the defaults.
 *
 * Auto order: a template can rotate its starting point by one unit every run, so the same
 * exercise isn't always the one you reach when you're tired.
 */

export type SupersetUnit<T> = { group: number | null; items: T[] };

/** Split an ordered list into units: each run of neighbours sharing a superset group, or a single exercise. */
export function groupBySuperset<T extends { supersetGroup: number | null }>(list: T[]): SupersetUnit<T>[] {
  const units: SupersetUnit<T>[] = [];
  for (const item of list) {
    const last = units[units.length - 1];
    if (item.supersetGroup !== null && last && last.group === item.supersetGroup) last.items.push(item);
    else units.push({ group: item.supersetGroup, items: [item] });
  }
  return units;
}

export type RestKind = 'rest' | 'superset' | 'final';

type Tickable = { id: number; supersetGroup: number | null; sets: { done: boolean }[] };

/**
 * Which rest the tick on `exerciseId` starts, given the day as it stands *after* the tick:
 * - `final` when that tick finished the whole unit (every set of the exercise, or of every
 *   exercise in its superset): next up is a different exercise;
 * - `superset` for any other tick inside a superset, where you go straight to the partner;
 * - `rest` otherwise.
 */
export function restKindFor(list: Tickable[], exerciseId: number): RestKind {
  const me = list.find((e) => e.id === exerciseId);
  if (!me) return 'rest';
  const unit = me.supersetGroup === null ? [me] : list.filter((e) => e.supersetGroup === me.supersetGroup);
  const complete = unit.every((e) => e.sets.length > 0 && e.sets.every((s) => s.done));
  if (complete) return 'final';
  return unit.length > 1 ? 'superset' : 'rest';
}

/** `final` is 0 when resting between exercises is switched off. */
export type RestDefaults = { rest: number; superset: number; final: number };

/**
 * How long the rest a tick starts runs, in seconds. An exercise can carry its own rest in its
 * template (`exerciseRest`, null = the timer's default):
 * - `rest`: the exercise's own time replaces the default between-set rest;
 * - `final`: the final-set rest exists because the walk to the next exercise needs less, so it is
 *   never longer than the exercise's own rest: 60 s curls stay 60 s, 4:00 squats still drop to it.
 *   Switched off, it is 0 whatever the exercise says: no rest starts;
 * - `superset`: the pair alternates, so the superset rest applies whatever the exercise says.
 */
export function restSecondsFor(kind: RestKind, exerciseRest: number | null, defaults: RestDefaults): number {
  const own = exerciseRest !== null && exerciseRest > 0 ? exerciseRest : null;
  if (kind === 'superset') return defaults.superset;
  if (kind === 'final') return own === null ? defaults.final : Math.min(own, defaults.final);
  return own ?? defaults.rest;
}

/**
 * Rotate the list's start by one unit per run; supersets move as one unit. `runs` is how many
 * times the template has been locked in so far: deriving the offset from history (rather than
 * storing it) means un-locking a day rotates back by itself.
 */
export function rotateForRun<T extends { supersetGroup: number | null }>(list: T[], runs: number): T[] {
  const units = groupBySuperset(list);
  if (units.length < 2) return list;
  const k = ((runs % units.length) + units.length) % units.length;
  return [...units.slice(k), ...units.slice(0, k)].flatMap((u) => u.items);
}
