import test from 'node:test';
import assert from 'node:assert/strict';
import { beats, bestTests, describeResult, firstAttempt, isTestKind, testKindsFor, testName, testResult } from '../exerciseTest.ts';

const A = (weight, reps, done = true) => ({ weight, reps, done });

test('a 1RM is the heaviest attempt that was ticked', () => {
  const r = testResult('1rm', [A(100, 1), A(105, 1), A(110, 1, false)]);
  assert.deepEqual(r, { weight: 105, reps: 1, value: 105, estimated: false });
  assert.equal(describeResult('1rm', r), '105 kg');
});

test('nothing ticked is no result yet', () => {
  assert.equal(testResult('1rm', [A(100, 1, false)]), null);
  assert.equal(testResult('max', []), null);
  assert.equal(testResult('max', [A(20, 0)]), null);
});

test('a 1RM attempt of more than one rep becomes an estimate', () => {
  const r = testResult('1rm', [A(100, 3)]);
  assert.equal(r.estimated, true);
  assert.equal(r.value, 110);
  assert.equal(describeResult('1rm', r), '≈ 110 kg (100 kg × 3)');
});

test('max reps is the most reps, at whatever weight it was done', () => {
  const r = testResult('max', [A(0, 18), A(0, 22), A(0, 25, false)]);
  assert.equal(r.value, 22);
  assert.equal(describeResult('max', r), '22 reps');
  assert.equal(describeResult('max', testResult('max', [A(20, 12)])), '12 reps @ 20 kg');
  assert.equal(describeResult('max', testResult('max', [A(0, 1)])), '1 rep');
});

test('a timed exercise is tested for time only', () => {
  assert.deepEqual(testKindsFor('time'), ['max']);
  assert.deepEqual(testKindsFor('reps'), ['1rm', 'max']);
  assert.equal(testName('max', 'time'), 'Max time test');
  assert.equal(testName('max'), 'Max reps test');
  assert.equal(testName('1rm'), '1RM test');
  assert.equal(describeResult('max', testResult('max', [A(0, 105)]), 'time'), '1:45');
});

test('only known kinds are test kinds', () => {
  assert.equal(isTestKind('1rm'), true);
  assert.equal(isTestKind('max'), true);
  assert.equal(isTestKind(null), false);
  assert.equal(isTestKind('amrap'), false);
});

test('max reps only compares tests done at the same weight', () => {
  const now = testResult('max', [A(20, 15)]);
  assert.equal(beats('max', now, testResult('max', [A(20, 12)])), true);
  assert.equal(beats('max', now, testResult('max', [A(20, 15)])), false);
  assert.equal(beats('max', now, testResult('max', [A(0, 25)])), null);
  assert.equal(beats('1rm', testResult('1rm', [A(110, 1)]), testResult('1rm', [A(105, 1)])), true);
});

test('a first 1RM starts at what the plan implies, rounded down to a plate', () => {
  // 80 × 8 → Epley 101.3 → 100
  assert.deepEqual(firstAttempt('1rm', [A(80, 8, false), A(80, 8, false)], null), { weight: 100, reps: 1 });
  // never below the working weight
  assert.deepEqual(firstAttempt('1rm', [A(1, 1, false)], null), { weight: 1, reps: 1 });
  // bodyweight has nothing to estimate from
  assert.deepEqual(firstAttempt('1rm', [A(0, 10, false)], null), { weight: 0, reps: 1 });
});

test('a repeat test starts from the last one', () => {
  assert.deepEqual(firstAttempt('1rm', [A(80, 8, false)], testResult('1rm', [A(105, 1)])), { weight: 105, reps: 1 });
  assert.deepEqual(firstAttempt('max', [A(80, 8, false)], testResult('max', [A(60, 14)])), { weight: 60, reps: 14 });
});

test('a first max-reps test starts at the heaviest planned set', () => {
  assert.deepEqual(firstAttempt('max', [A(60, 10, false), A(70, 6, false)], null), { weight: 70, reps: 6 });
  assert.deepEqual(firstAttempt('max', [], null), { weight: 0, reps: 10 });
});

test('the best test of each kind is marked once there is more than one', () => {
  const T = (id, exerciseId, kind, date, attempts) => ({ id, exerciseId, kind, date, result: testResult(kind, attempts) });
  const tests = [
    T(1, 1, '1rm', '2026-12-10', [A(110, 1)]),
    T(2, 1, '1rm', '2026-11-01', [A(110, 1)]),
    T(3, 1, '1rm', '2026-10-01', [A(100, 1)]),
    T(4, 1, 'max', '2026-12-01', [A(60, 14)]), // alone at 60 kg
    T(5, 1, 'max', '2026-11-20', [A(50, 20)]),
    T(6, 1, 'max', '2026-11-10', [A(50, 18)]),
    T(7, 2, '1rm', '2026-12-10', [A(60, 1)]), // alone for its exercise
  ];
  assert.deepEqual([...bestTests(tests, (t) => t.id)].sort(), [2, 5]);
});
