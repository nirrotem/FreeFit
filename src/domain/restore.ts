/**
 * The judgement calls of reading a backup back in, kept pure so they can be tested: which
 * same-named plan a row or a logged day belongs to, and where progression and exercise variety
 * had got to when the file doesn't say (files from before it did, the original app's included).
 */

/** Case- and space-insensitive, the way names are matched everywhere in the app. */
export const nameKey = (v: string | undefined) => (v ?? '').trim().toLowerCase();

type Row = Record<string, string>;
const exerciseRowKey = (r: Row, block: string) => [block, nameKey(r.parent), nameKey(r.name), Number(r.position) || 0].join('|');

/**
 * Which template-exercise row each target set belongs to, both given as places in the file.
 * Every export writes a template's exercise and then that exercise's sets, so a set belongs to
 * the matching exercise row just before it. That still holds when two blocks each have a "Push"
 * and the set row doesn't name its block (older files). A set with no such row before it (a
 * re-sorted file) is left out, to be looked up another way.
 */
export function targetSetOwners(records: Row[]): Map<number, number> {
  const latest = new Map<string, number>();
  const owners = new Map<number, number>();
  records.forEach((r, index) => {
    if (r.record === 'template_exercise') {
      latest.set(exerciseRowKey(r, nameKey(r.schedule)), index);
      latest.set(exerciseRowKey(r, '*'), index);
    } else if (r.record === 'template_set') {
      const owner = latest.get(exerciseRowKey(r, r.schedule ? nameKey(r.schedule) : '*'));
      if (owner !== undefined) owners.set(index, owner);
    }
  });
  return owners;
}

export type CandidatePlan = { id: number; scheduleId: number; items: Set<string> };

/**
 * The plan a logged day was run from, among plans sharing its name in different blocks, when
 * the day doesn't say which block (older files). The active block's is the one being trained
 * now, so the one whose recent runs matter: it takes the day unless the day has nothing at all
 * in common with it. Otherwise the plan sharing the most with the day, the earlier on a tie.
 */
export function planForDay(candidates: CandidatePlan[], activeScheduleId: number | null, done: string[]): number | null {
  if (candidates.length === 0) return null;
  const overlap = (p: CandidatePlan) => done.filter((n) => p.items.has(n)).length;
  const current = candidates.find((p) => p.scheduleId === activeScheduleId);
  if (current && (overlap(current) > 0 || done.length === 0)) return current.id;
  return candidates.map((p, i) => ({ p, i })).sort((a, b) => overlap(b.p) - overlap(a.p) || a.i - b.i)[0].p.id;
}

/**
 * The run a template exercise last progressed from, given the dates it was run (newest first).
 * A run is only applied when the next one is locked in, so the targets in a file already carry
 * every run but the newest: the one before it is the last one used up, and the newest is still
 * to be judged. Erring this way never applies a run twice.
 */
export function progressedFromRuns(datesNewestFirst: string[]): string | null {
  return datesNewestFirst[1] ?? null;
}

/**
 * Where an exercise's variety count starts: how many of its template's runs came before the
 * exercise's latest unbroken stretch in the slot (a swap, or the template's first run). An
 * exercise that hasn't been run yet starts counting from now.
 */
export function varietyFromRuns(templateRunsOldestFirst: string[], datesWithExercise: Set<string>): number {
  let start = templateRunsOldestFirst.length;
  while (start > 0 && datesWithExercise.has(templateRunsOldestFirst[start - 1])) start--;
  return start;
}
