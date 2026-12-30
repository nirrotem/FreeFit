import test from 'node:test';
import assert from 'node:assert/strict';
import { groupBySuperset, restKindFor, restSecondsFor, rotateForRun } from '../ordering.ts';

const ex = (id, supersetGroup, done = [], total = 3) => ({
  id,
  supersetGroup,
  sets: Array.from({ length: total }, (_, i) => ({ done: done.includes(i) })),
});

test('groupBySuperset keeps neighbours with the same group together, singles alone', () => {
  const units = groupBySuperset([ex(1, null), ex(2, 7), ex(3, 7), ex(4, null), ex(5, 9)]);
  assert.deepEqual(
    units.map((u) => [u.group, u.items.map((i) => i.id)]),
    [
      [null, [1]],
      [7, [2, 3]],
      [null, [4]],
      [9, [5]],
    ],
  );
});

test('groupBySuperset does not merge the same group across a gap', () => {
  const units = groupBySuperset([ex(1, 7), ex(2, null), ex(3, 7)]);
  assert.equal(units.length, 3);
});

test('restKindFor: plain exercise, sets still to go → normal rest', () => {
  assert.equal(restKindFor([ex(1, null, [0]), ex(2, null)], 1), 'rest');
});

test('restKindFor: the tick that finishes an exercise → final-set rest', () => {
  assert.equal(restKindFor([ex(1, null, [0, 1, 2]), ex(2, null)], 1), 'final');
  // A one-set exercise is finished by its only tick.
  assert.equal(restKindFor([ex(1, null, [0], 1)], 1), 'final');
});

test('restKindFor: any tick inside an unfinished superset → superset rest', () => {
  assert.equal(restKindFor([ex(1, 5), ex(2, 5)], 1), 'superset');
  assert.equal(restKindFor([ex(1, 5, [0]), ex(2, 5)], 2), 'superset');
  // One side complete, the partner still has sets: the unit isn't done.
  assert.equal(restKindFor([ex(1, 5, [0, 1, 2]), ex(2, 5, [0])], 1), 'superset');
});

test('restKindFor: the tick that finishes every exercise of a superset → final-set rest', () => {
  assert.equal(restKindFor([ex(1, 5, [0, 1, 2]), ex(2, 5, [0, 1, 2])], 2), 'final');
});

test('restKindFor: a superset with no partner left behaves like a plain exercise', () => {
  assert.equal(restKindFor([ex(1, 5, [0]), ex(2, null)], 1), 'rest');
  assert.equal(restKindFor([ex(1, 5, [0, 1, 2]), ex(2, null)], 1), 'final');
});

test('restKindFor: an exercise with no sets never counts as finished', () => {
  assert.equal(restKindFor([ex(1, null, [], 0)], 1), 'rest');
  assert.equal(restKindFor([ex(1, 5, [0, 1, 2]), ex(2, 5, [], 0)], 1), 'superset');
});

test('rotateForRun rotates one unit per run and wraps', () => {
  const list = [ex(1, null), ex(2, null), ex(3, null)];
  const ids = (l) => l.map((e) => e.id);
  assert.deepEqual(ids(rotateForRun(list, 0)), [1, 2, 3]);
  assert.deepEqual(ids(rotateForRun(list, 1)), [2, 3, 1]);
  assert.deepEqual(ids(rotateForRun(list, 2)), [3, 1, 2]);
  assert.deepEqual(ids(rotateForRun(list, 3)), [1, 2, 3]);
});

test('rotateForRun moves a superset as one unit', () => {
  const list = [ex(1, null), ex(2, 4), ex(3, 4), ex(4, null)];
  const ids = (l) => l.map((e) => e.id);
  assert.deepEqual(ids(rotateForRun(list, 1)), [2, 3, 4, 1]);
  assert.deepEqual(ids(rotateForRun(list, 2)), [4, 1, 2, 3]);
  assert.deepEqual(ids(rotateForRun(list, 3)), [1, 2, 3, 4]);
});

test('rotateForRun leaves a single unit alone', () => {
  const list = [ex(1, 2), ex(2, 2)];
  assert.deepEqual(rotateForRun(list, 5).map((e) => e.id), [1, 2]);
  assert.deepEqual(rotateForRun([], 5), []);
});

const DEFAULTS = { rest: 180, superset: 120, final: 120 };

test('restSecondsFor: no rest of its own → the timer defaults', () => {
  assert.equal(restSecondsFor('rest', null, DEFAULTS), 180);
  assert.equal(restSecondsFor('final', null, DEFAULTS), 120);
  assert.equal(restSecondsFor('superset', null, DEFAULTS), 120);
});

test("restSecondsFor: an exercise's own rest replaces the between-set rest, longer or shorter", () => {
  assert.equal(restSecondsFor('rest', 90, DEFAULTS), 90);
  assert.equal(restSecondsFor('rest', 240, DEFAULTS), 240);
});

test('restSecondsFor: the last set takes the shorter of its own rest and the final-set rest', () => {
  assert.equal(restSecondsFor('final', 60, DEFAULTS), 60);
  assert.equal(restSecondsFor('final', 240, DEFAULTS), 120);
});

test('restSecondsFor: rest between exercises switched off → none after the last set, the others as they were', () => {
  const off = { ...DEFAULTS, final: 0 };
  for (const own of [null, 60, 240]) assert.equal(restSecondsFor('final', own, off), 0);
  assert.equal(restSecondsFor('rest', null, off), 180);
  assert.equal(restSecondsFor('rest', 90, off), 90);
  assert.equal(restSecondsFor('superset', null, off), 120);
});

test('restSecondsFor: a superset keeps the superset rest', () => {
  assert.equal(restSecondsFor('superset', 60, DEFAULTS), 120);
  assert.equal(restSecondsFor('superset', 240, DEFAULTS), 120);
});

test('restSecondsFor: zero or negative is treated as no rest of its own', () => {
  assert.equal(restSecondsFor('rest', 0, DEFAULTS), 180);
  assert.equal(restSecondsFor('final', -5, DEFAULTS), 120);
});
