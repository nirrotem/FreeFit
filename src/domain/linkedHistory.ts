import type { Run } from './progressionCore';

/**
 * Linked exercises: the same exercise in two or more templates, progressing as one. Each linked
 * row keeps identical targets (see `syncLinked`), so a run of any of them can be judged against
 * any of them. This is the pure half: merging their logged runs into one history.
 */

/** One template row's logged runs, as progression would read them for that row alone. */
export type LinkedSource = {
  /** The row's runs, newest first. Their sets carry this row's template-set ids. */
  runs: Run[];
  /** The row's own template-set ids, in set order. */
  setIds: number[];
  /** ISO time the row took over another row's numbers (null = all its runs count). */
  linkedAt: string | null;
};

/** A run counts unless it was locked before its row took over another row's numbers. */
export function counts(run: Run, linkedAt: string | null): boolean {
  if (linkedAt === null) return true;
  return run.lockedAt !== null && run.lockedAt >= linkedAt;
}

/**
 * Re-address a partner's run to this row: a logged set that came from the partner's n-th set is
 * paired with this row's n-th set. A set whose template set is gone keeps no id (and is then
 * paired by position, the same fallback progression already uses).
 */
export function readdress(run: Run, from: number[], to: number[]): Run {
  return {
    ...run,
    sets: run.sets.map((s) => {
      if (s.templateSetId == null) return { ...s, templateSetId: null };
      const at = from.indexOf(s.templateSetId);
      return { ...s, templateSetId: at >= 0 && at < to.length ? to[at] : null };
    }),
  };
}

/**
 * The history progression should judge `own` by: its own runs plus its partners', each kept only
 * from when its row joined the shared numbers, addressed to `own`'s sets, newest first. A date can
 * only hold one workout, so a date seen twice is the same run and is kept once.
 */
export function mergeLinkedRuns(own: LinkedSource, partners: LinkedSource[], limit = 12): Run[] {
  const all: Run[] = own.runs.filter((r) => counts(r, own.linkedAt));
  for (const p of partners) {
    for (const r of p.runs) if (counts(r, p.linkedAt)) all.push(readdress(r, p.setIds, own.setIds));
  }
  const seen = new Set<string>();
  return all
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
    .filter((r) => (seen.has(r.date) ? false : (seen.add(r.date), true)))
    .slice(0, limit);
}

/** Short description of a row's targets, for choosing whose numbers a new link keeps. */
export function describeSets(sets: { weight: number; reps: number }[]): string {
  if (sets.length === 0) return 'no sets';
  const kg = (w: number) => `${Math.round(w * 100) / 100} kg`;
  const one = (s: { weight: number; reps: number }) => (s.weight === 0 ? `${s.reps}` : `${kg(s.weight)} × ${s.reps}`);
  const same = sets.every((s) => s.weight === sets[0].weight && s.reps === sets[0].reps);
  if (same) {
    const n = sets.length === 1 ? '1 set' : `${sets.length} sets`;
    return sets[0].weight === 0 ? `${n} of ${sets[0].reps}` : `${n} of ${one(sets[0])}`;
  }
  return sets.map(one).join(', ');
}
