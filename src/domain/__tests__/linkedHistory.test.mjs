import assert from 'node:assert/strict';
import { test } from 'node:test';
import { counts, describeSets, mergeLinkedRuns, readdress } from '../linkedHistory.ts';
import { progressExercise } from '../progressionCore.ts';

const S = (templateSetId, weight, reps, done = true) => ({ weight, reps, done, templateSetId });
const run = (date, sets, lockedAt = `${date}T10:00:00.000Z`) => ({ date, lockedAt, sets });

test('a run counts unless it was locked before its row joined the link', () => {
  assert.equal(counts(run('2026-12-01', []), null), true);
  assert.equal(counts(run('2026-12-01', []), '2026-12-02T00:00:00.000Z'), false);
  assert.equal(counts(run('2026-12-03', []), '2026-12-02T00:00:00.000Z'), true);
  assert.equal(counts(run('2026-12-03', [], null), '2026-12-02T00:00:00.000Z'), false);
});

test("a partner's sets are paired with this row's sets by position", () => {
  const r = readdress(run('2026-12-01', [S(21, 60, 8), S(22, 60, 8), S(null, 60, 8), S(99, 60, 8)]), [21, 22, 23], [11, 12, 13]);
  assert.deepEqual(r.sets.map((s) => s.templateSetId), [11, 12, null, null]);
});

test('own and partner runs merge newest first, each from when its row joined', () => {
  const own = { runs: [run('2026-12-04', [S(11, 60, 8)]), run('2026-11-27', [S(11, 55, 8)])], setIds: [11], linkedAt: '2026-12-02T00:00:00.000Z' };
  const partner = { runs: [run('2026-12-01', [S(21, 60, 8)]), run('2026-11-24', [S(21, 57.5, 8)])], setIds: [21], linkedAt: null };
  const merged = mergeLinkedRuns(own, [partner]);
  // Own 27 Nov was before this row took the shared numbers: dropped. The partner's history all counts.
  assert.deepEqual(merged.map((r) => r.date), ['2026-12-04', '2026-12-01', '2026-11-24']);
  assert.deepEqual(merged[1].sets.map((s) => s.templateSetId), [11]);
});

test('merging keeps a limit and never repeats a date', () => {
  const own = { runs: [run('2026-12-04', [S(11, 60, 8)])], setIds: [11], linkedAt: null };
  const partner = { runs: [run('2026-12-04', [S(21, 60, 8)]), run('2026-12-01', [S(21, 60, 8)])], setIds: [21], linkedAt: null };
  assert.deepEqual(mergeLinkedRuns(own, [partner]).map((r) => r.date), ['2026-12-04', '2026-12-01']);
  assert.equal(mergeLinkedRuns(own, [partner], 1).length, 1);
});

test('a good run in the other workout moves this one on (end to end through progression)', () => {
  // Push A's bench is linked with Push B's. Monday's Push A run was good; Thursday Push B is planned.
  const targetsB = [{ id: 11, weight: 60, reps: 8, updatedAt: null }, { id: 12, weight: 60, reps: 8, updatedAt: null }];
  const pushA = { runs: [run('2026-12-07', [S(21, 60, 8), S(22, 60, 8)])], setIds: [21, 22], linkedAt: null };
  const pushB = { runs: [run('2026-12-03', [S(11, 57.5, 8), S(12, 57.5, 8)])], setIds: [11, 12], linkedAt: '2026-12-05T09:00:00.000Z' };
  const history = mergeLinkedRuns(pushB, [pushA]);
  const rule = { mode: 'auto', increment: 2.5, everyRuns: 1, repMin: 6, repMax: 10, lastProgressedFrom: '2026-11-30' };
  const o = progressExercise(targetsB, rule, history);
  assert.equal(o.kind, 'rep');
  assert.deepEqual(o.sets.map((s) => [s.id, s.weight, s.reps]), [[11, 60, 9], [12, 60, 9]]);
  assert.equal(o.from, '2026-12-07');
  // Weight only: the same run adds weight to Push B instead.
  const lin = progressExercise(targetsB, { ...rule, mode: 'linear' }, history);
  assert.deepEqual(lin.sets.map((s) => [s.weight, s.reps]), [[62.5, 8], [62.5, 8]]);
});

test('once a linked run has been used, the other workout does not use it again', () => {
  const targets = [{ id: 11, weight: 60, reps: 9, updatedAt: null }];
  const history = mergeLinkedRuns({ runs: [], setIds: [11], linkedAt: null }, [{ runs: [run('2026-12-07', [S(21, 60, 8)])], setIds: [21], linkedAt: null }]);
  const o = progressExercise(targets, { mode: 'auto', increment: 2.5, everyRuns: 1, repMin: 6, repMax: 10, lastProgressedFrom: '2026-12-07' }, history);
  assert.equal(o.kind, 'applied');
  assert.equal(o.changes, false);
});

test('describeSets reads straight sets and pyramids', () => {
  assert.equal(describeSets([{ weight: 70, reps: 8 }, { weight: 70, reps: 8 }, { weight: 70, reps: 8 }]), '3 sets of 70 kg × 8');
  assert.equal(describeSets([{ weight: 0, reps: 12 }, { weight: 0, reps: 12 }]), '2 sets of 12');
  assert.equal(describeSets([{ weight: 60, reps: 10 }, { weight: 65, reps: 8 }]), '60 kg × 10, 65 kg × 8');
  assert.equal(describeSets([{ weight: 62.5, reps: 5 }]), '1 set of 62.5 kg × 5');
  assert.equal(describeSets([]), 'no sets');
});
