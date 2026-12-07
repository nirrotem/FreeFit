import assert from 'node:assert/strict';
import { test } from 'node:test';
import { progressExercise, describeRule, DELOAD_AFTER_FAILS } from '../progressionCore.ts';
import { anchorRange, inferProfile } from '../exerciseProfile.ts';

const T = (id, weight, reps, updatedAt = null) => ({ id, weight, reps, updatedAt });
const P = (weight, reps, done = true) => ({ weight, reps, done });
const run = (date, sets, lockedAt = `${date}T10:00:00.000Z`) => ({ date, lockedAt, sets });
const auto = (over = {}) => ({ mode: 'auto', increment: 2.5, everyRuns: 1, repMin: 6, repMax: 10, lastProgressedFrom: null, ...over });

test('no runs → nothing', () => {
  const o = progressExercise([T(1, 60, 6)], auto(), []);
  assert.equal(o.kind, 'none');
  assert.equal(o.changes, false);
});

test('rep step when all sets ticked at target and below max', () => {
  const o = progressExercise([T(1, 60, 6), T(2, 60, 5)], auto(), [run('2026-09-17', [P(60, 6), P(60, 5)])]);
  assert.equal(o.kind, 'rep');
  assert.deepEqual(o.sets.map((s) => s.reps), [7, 6]);
  assert.equal(o.from, '2026-09-17');
});

test('a ticked but short set is a failure → repeat', () => {
  const o = progressExercise([T(1, 7.5, 12), T(2, 7.5, 12)], auto({ increment: 1.25, repMin: 10, repMax: 20 }), [
    run('2026-09-17', [P(7.5, 12), P(7.5, 11)]),
  ]);
  assert.equal(o.kind, 'repeat');
  assert.equal(o.changes, false);
});

test('lighter weight than target is a failure even if ticked', () => {
  const o = progressExercise([T(1, 60, 10)], auto(), [run('2026-09-17', [P(55, 10)])]);
  assert.equal(o.kind, 'repeat');
});

test('never lowers reps on success; overshoot carries forward', () => {
  const o = progressExercise([T(1, 40, 11), T(2, 40, 8)], auto(), [run('2026-09-17', [P(40, 13), P(40, 8)])]);
  assert.equal(o.kind, 'rep');
  assert.deepEqual(o.sets.map((s) => s.reps), [13, 9]); // 13 already ≥ max(10, 11→) holds; 8 → 9
});

test('weight step when every set is at rep_max, reps back to min', () => {
  const o = progressExercise([T(1, 60, 10), T(2, 60, 10)], auto(), [run('2026-09-17', [P(60, 10), P(60, 10)])]);
  assert.equal(o.kind, 'weight');
  assert.deepEqual(o.sets.map((s) => [s.weight, s.reps]), [[62.5, 6], [62.5, 6]]);
  assert.equal(o.label, '+2.5 kg · 6 reps');
});

test('performed weight above target becomes the base for the weight step', () => {
  const o = progressExercise([T(1, 60, 10)], auto(), [run('2026-09-17', [P(65, 10)])]);
  assert.equal(o.kind, 'weight');
  assert.equal(o.sets[0].weight, 67.5);
});

test('a target edited by hand after the run supersedes that run: no step, no failure', () => {
  // Lowered the weight after a good run → the edit stands until a run at the new target.
  const o = progressExercise([T(1, 55, 8, '2026-09-18T09:00:00.000Z')], auto(), [run('2026-09-17', [P(60, 10)])]);
  assert.equal(o.kind, 'none');
  assert.deepEqual([o.sets[0].weight, o.sets[0].reps], [55, 8]);
  // Raised the target after a run that would now look like a miss → not a failure either.
  const fails = ['2026-09-19', '2026-09-12', '2026-09-05'].map((d) => run(d, [P(60, 10)]));
  const o2 = progressExercise([T(1, 65, 10, '2026-09-20T09:00:00.000Z')], auto(), fails);
  assert.equal(o2.kind, 'none');
});

test('carried-forward overshoot does not widen the range; weight step still happens at rep_max', () => {
  // After a rep step the stored targets may sit above rep_max (13 > 10); that must not become the new max.
  const o = progressExercise([T(1, 40, 13), T(2, 40, 9)], auto(), [run('2026-09-17', [P(40, 13), P(40, 9)])]);
  assert.equal(o.kind, 'rep');
  assert.deepEqual(o.sets.map((s) => s.reps), [13, 10]);
  const o2 = progressExercise([T(1, 40, 13), T(2, 40, 10)], auto(), [run('2026-09-17', [P(40, 13), P(40, 10)])]);
  assert.equal(o2.kind, 'weight'); // both ≥ 10 → step, not "wait until 13"
  assert.deepEqual(o2.sets.map((s) => [s.weight, s.reps]), [[42.5, 6], [42.5, 6]]);
});

test('a 0 kg target lifted with added weight is judged as a weighted lift, not bodyweight', () => {
  const o = progressExercise([T(1, 0, 15), T(2, 0, 15)], auto({ repMin: 8, repMax: 15 }), [run('2026-09-17', [P(5, 15), P(5, 15)])]);
  assert.equal(o.kind, 'weight');
  assert.deepEqual(o.sets.map((s) => [s.weight, s.reps]), [[7.5, 8], [7.5, 8]]);
});

test('sets logged with template-set ids pair by id, and a prescribed set missing from the run blocks success', () => {
  const byId = (id, weight, reps) => ({ weight, reps, done: true, templateSetId: id });
  // Pyramid 10/8/6; the user deleted set 1 on the day and did the other two → not a clean pass.
  const o = progressExercise([T(1, 60, 10), T(2, 60, 8), T(3, 60, 6)], auto(), [run('2026-09-17', [byId(2, 60, 8), byId(3, 60, 6)])]);
  assert.equal(o.kind, 'repeat');
  // Same run with all three present, in a different order → passes and pairs correctly.
  const o2 = progressExercise([T(1, 60, 10), T(2, 60, 8), T(3, 60, 6)], auto(), [run('2026-09-17', [byId(3, 60, 6), byId(1, 60, 10), byId(2, 60, 8)])]);
  assert.equal(o2.kind, 'rep');
  assert.deepEqual(o2.sets.map((s) => s.reps), [10, 9, 7]); // set 1 already at rep_max holds; the others step
});

test('bodyweight holds at max with a nudge, never adds weight', () => {
  const o = progressExercise([T(1, 0, 15), T(2, 0, 15)], auto({ repMin: 8, repMax: 15 }), [run('2026-09-17', [P(0, 15), P(0, 15)])]);
  assert.equal(o.kind, 'hold');
  assert.equal(o.changes, false);
  assert.match(o.label, /add weight/);
});

test('bodyweight with weight entered behaves as a normal weighted lift', () => {
  const o = progressExercise([T(1, 5, 15)], auto({ repMin: 8, repMax: 15 }), [run('2026-09-17', [P(5, 15)])]);
  assert.equal(o.kind, 'weight');
  assert.deepEqual([o.sets[0].weight, o.sets[0].reps], [7.5, 8]);
});

test('runs at or before lastProgressedFrom are consumed → applied, no double bump', () => {
  const o = progressExercise([T(1, 62.5, 6)], auto({ lastProgressedFrom: '2026-09-17' }), [run('2026-09-17', [P(60, 10)])]);
  assert.equal(o.kind, 'applied');
  assert.equal(o.changes, false);
});

test('un-locking the run that triggered a bump leaves nothing fresh → no second bump', () => {
  const o = progressExercise([T(1, 62.5, 6)], auto({ lastProgressedFrom: '2026-09-17' }), [run('2026-09-10', [P(60, 10)])]);
  assert.equal(o.kind, 'applied');
});

test('skipped run (nothing ticked) neither bumps nor counts as a failure', () => {
  const o = progressExercise([T(1, 60, 8)], auto(), [run('2026-09-17', [P(60, 8, false)])]);
  assert.equal(o.kind, 'skipped');
});

test(`deload by weight after ${DELOAD_AFTER_FAILS} straight failures on a heavy lift`, () => {
  const fails = ['2026-09-19', '2026-09-12', '2026-09-05'].map((d) => run(d, [P(60, 7)]));
  const o = progressExercise([T(1, 60, 8)], auto(), fails);
  assert.equal(o.kind, 'deload-weight');
  assert.deepEqual([o.sets[0].weight, o.sets[0].reps], [57.5, 8]);
});

test('deload by reps when the increment is a large share of the load', () => {
  const fails = ['2026-09-19', '2026-09-12', '2026-09-05'].map((d) => run(d, [P(7.5, 11)]));
  const o = progressExercise([T(1, 7.5, 12)], auto({ increment: 1.25, repMin: 10, repMax: 20 }), fails);
  assert.equal(o.kind, 'deload-reps');
  assert.deepEqual([o.sets[0].weight, o.sets[0].reps], [7.5, 11]);
});

test('two failures is not yet a deload', () => {
  const fails = ['2026-09-19', '2026-09-12'].map((d) => run(d, [P(60, 7)]));
  const o = progressExercise([T(1, 60, 8)], auto(), fails);
  assert.equal(o.kind, 'repeat');
});

test('a deload consumes its run; failures before lastProgressedFrom do not cascade', () => {
  const fails = ['2026-09-26', '2026-09-19', '2026-09-12', '2026-09-05'].map((d) => run(d, [P(57.5, 7)]));
  const o = progressExercise([T(1, 57.5, 8)], auto({ lastProgressedFrom: '2026-09-19' }), fails);
  assert.equal(o.kind, 'repeat'); // only 26 Sep is fresh → one failure
});

test('skipped runs inside a failure streak are ignored, not streak-breaking', () => {
  const runs = [run('2026-09-26', [P(60, 7)]), run('2026-09-19', [P(60, 8, false)]), run('2026-09-12', [P(60, 7)]), run('2026-09-05', [P(60, 7)])];
  const o = progressExercise([T(1, 60, 8)], auto(), runs);
  assert.equal(o.kind, 'deload-weight');
});

test('every 2nd run: the first good run holds without consuming anything, the second steps', () => {
  const first = progressExercise([T(1, 60, 6)], auto({ everyRuns: 2 }), [run('2026-09-17', [P(60, 6)])]);
  assert.equal(first.kind, 'hold');
  assert.equal(first.label, '1/2 runs');
  assert.equal(first.from, null);
  assert.equal(first.changes, false);
  const second = progressExercise([T(1, 60, 6)], auto({ everyRuns: 2 }), [run('2026-09-19', [P(60, 6)]), run('2026-09-17', [P(60, 6)])]);
  assert.equal(second.kind, 'rep');
  assert.equal(second.sets[0].reps, 7);
  assert.equal(second.from, '2026-09-19');
});

test('every 2nd run: a run that fell short in between neither counts nor resets the tally', () => {
  const runs = [run('2026-09-21', [P(60, 6)]), run('2026-09-19', [P(60, 5)]), run('2026-09-17', [P(60, 6)])];
  const o = progressExercise([T(1, 60, 6)], auto({ everyRuns: 2 }), runs);
  assert.equal(o.kind, 'rep');
  // Only the good runs count: two of them, so the step lands.
  assert.equal(o.from, '2026-09-21');
});

test('every 3rd run: the weight step also waits for the tally', () => {
  const at = [T(1, 60, 10), T(2, 60, 10)]; // both at rep_max
  const twice = [run('2026-09-19', [P(60, 10), P(60, 10)]), run('2026-09-17', [P(60, 10), P(60, 10)])];
  assert.equal(progressExercise(at, auto({ everyRuns: 3 }), twice).kind, 'hold');
  const thrice = [run('2026-09-21', [P(60, 10), P(60, 10)]), ...twice];
  const o = progressExercise(at, auto({ everyRuns: 3 }), thrice);
  assert.equal(o.kind, 'weight');
  assert.equal(o.sets[0].weight, 62.5);
  assert.equal(o.sets[0].reps, 6);
});

test('a fractional increment is used as typed', () => {
  const o = progressExercise([T(1, 60, 10)], auto({ increment: 1.75 }), [run('2026-09-17', [P(60, 10)])]);
  assert.equal(o.kind, 'weight');
  assert.equal(o.sets[0].weight, 61.75);
});

test('progression switched off never changes anything', () => {
  const o = progressExercise([T(1, 60, 10)], { mode: 'none', increment: 2.5, everyRuns: 1, repMin: null, repMax: null, lastProgressedFrom: null }, [run('2026-09-17', [P(60, 10)])]);
  assert.equal(o.kind, 'none');
});

// --- weight only ('linear') ------------------------------------------------------------------

const linear = (over = {}) => auto({ mode: 'linear', ...over });

test('weight only: a good run adds the kg step and leaves the reps alone', () => {
  const o = progressExercise([T(1, 60, 8), T(2, 60, 8), T(3, 60, 8)], linear(), [run('2026-09-17', [P(60, 8), P(60, 8), P(60, 8)])]);
  assert.equal(o.kind, 'weight');
  assert.deepEqual(o.sets.map((s) => [s.weight, s.reps]), [[62.5, 8], [62.5, 8], [62.5, 8]]);
  assert.equal(o.label, '+2.5 kg');
  assert.equal(o.range, null);
  assert.equal(o.changes, true);
  assert.equal(o.from, '2026-09-17');
});

test('weight only: reps below the top of the range still step weight, not reps', () => {
  // Double progression would add a rep here (6 < 10); weight only goes straight to the bar.
  const o = progressExercise([T(1, 100, 5)], linear({ repMin: 6, repMax: 10 }), [run('2026-09-17', [P(100, 5)])]);
  assert.equal(o.kind, 'weight');
  assert.deepEqual([o.sets[0].weight, o.sets[0].reps], [102.5, 5]);
});

test('weight only: pyramid reps are kept set by set', () => {
  const o = progressExercise([T(1, 60, 10), T(2, 65, 8), T(3, 70, 6)], linear(), [run('2026-09-17', [P(60, 10), P(65, 8), P(70, 6)])]);
  assert.deepEqual(o.sets.map((s) => [s.weight, s.reps]), [[62.5, 10], [67.5, 8], [72.5, 6]]);
});

test('weight only: extra reps on the day do not become the new target', () => {
  const o = progressExercise([T(1, 60, 8)], linear(), [run('2026-09-17', [P(60, 11)])]);
  assert.deepEqual([o.sets[0].weight, o.sets[0].reps], [62.5, 8]);
});

test('weight only: a short set repeats the target', () => {
  const o = progressExercise([T(1, 60, 8)], linear(), [run('2026-09-17', [P(60, 7)])]);
  assert.equal(o.kind, 'repeat');
  assert.equal(o.changes, false);
});

test('weight only: every 2nd good run', () => {
  const first = progressExercise([T(1, 60, 8)], linear({ everyRuns: 2 }), [run('2026-09-17', [P(60, 8)])]);
  assert.equal(first.kind, 'hold');
  assert.equal(first.label, '1/2 runs');
  const second = progressExercise([T(1, 60, 8)], linear({ everyRuns: 2 }), [run('2026-09-19', [P(60, 8)]), run('2026-09-17', [P(60, 8)])]);
  assert.equal(second.kind, 'weight');
  assert.deepEqual([second.sets[0].weight, second.sets[0].reps], [62.5, 8]);
});

test(`weight only: ${DELOAD_AFTER_FAILS} misses deload by weight even when the step is a big share of the load`, () => {
  const fails = ['2026-09-19', '2026-09-12', '2026-09-05'].map((d) => run(d, [P(7.5, 11)]));
  // Double progression would take a rep off here (1.25 kg is 17% of 7.5 kg); weight only keeps the reps.
  const o = progressExercise([T(1, 7.5, 12)], linear({ increment: 1.25 }), fails);
  assert.equal(o.kind, 'deload-weight');
  assert.deepEqual([o.sets[0].weight, o.sets[0].reps], [6.25, 12]);
});

test('weight only: a 0 kg exercise gets weight added (that is what was asked for)', () => {
  const o = progressExercise([T(1, 0, 10)], linear(), [run('2026-09-17', [P(0, 10)])]);
  assert.equal(o.kind, 'weight');
  assert.deepEqual([o.sets[0].weight, o.sets[0].reps], [2.5, 10]);
});

test('weight only: a 0 kg step consumes the run without changing anything', () => {
  const o = progressExercise([T(1, 60, 8)], linear({ increment: 0 }), [run('2026-09-17', [P(60, 8)])]);
  assert.equal(o.changes, false);
  assert.equal(o.from, '2026-09-17');
});

test('describeRule names each mode', () => {
  const rule = { increment: 2.5, everyRuns: 1, repMin: 6, repMax: 10 };
  assert.equal(describeRule('linear', rule, false), '+2.5 kg each good run, same reps.');
  assert.equal(describeRule('linear', { ...rule, everyRuns: 2 }, false), '+2.5 kg every 2 good runs, same reps.');
  assert.match(describeRule('auto', rule, false), /until every set hits 10/);
  assert.equal(describeRule('none', rule, false), null);
});

// --- heavier with fewer reps --------------------------------------------------------------

test('a heavier set with fewer reps is a pass, and the next step builds on what was done', () => {
  // Target 60×10; the lifter chose 65 and got 8. Double progression: +1 rep at 65.
  const o = progressExercise([T(1, 60, 10), T(2, 60, 10)], auto({ repMin: 6, repMax: 12 }), [run('2026-09-17', [P(65, 8), P(65, 8)])]);
  assert.equal(o.kind, 'rep');
  assert.deepEqual(o.sets.map((s) => [s.weight, s.reps]), [[65, 9], [65, 9]]);
});

test('a heavier set mixed with sets at target still passes; each set builds on its own', () => {
  const o = progressExercise([T(1, 60, 10), T(2, 60, 10)], auto({ repMin: 6, repMax: 12 }), [run('2026-09-17', [P(65, 8), P(60, 10)])]);
  assert.equal(o.kind, 'rep');
  assert.deepEqual(o.sets.map((s) => [s.weight, s.reps]), [[65, 9], [60, 11]]);
});

test('weight only: a heavier set with fewer reps keeps its reps and adds the step on top', () => {
  const o = progressExercise([T(1, 60, 10)], linear(), [run('2026-09-17', [P(65, 8)])]);
  assert.equal(o.kind, 'weight');
  assert.deepEqual([o.sets[0].weight, o.sets[0].reps], [67.5, 8]);
});

test('a heavier set that was not ticked is still not a pass', () => {
  const o = progressExercise([T(1, 60, 10), T(2, 60, 10)], auto(), [run('2026-09-17', [P(65, 8, false), P(60, 10)])]);
  assert.equal(o.kind, 'repeat');
});

test('profile inference picks specific buckets before generic words', () => {
  assert.equal(inferProfile('Romanian Deadlift', 'Legs').kind, 'compound');
  assert.equal(inferProfile('Deadlift', 'Back').kind, 'heavy');
  assert.equal(inferProfile('Leg Extension', 'Legs').kind, 'machine');
  assert.equal(inferProfile('Dumbbell Overhead Triceps Extension', 'Triceps').kind, 'isolation');
  assert.equal(inferProfile('Lateral Machine Raise', 'Shoulders').kind, 'light-isolation');
  assert.equal(inferProfile('Back Raises', 'Back').kind, 'machine');
  assert.equal(inferProfile('Pull Up', 'Back').kind, 'bodyweight');
  assert.equal(inferProfile('Seated Calf Raise', 'Legs').kind, 'trunk');
  assert.equal(inferProfile('Tib Bar', 'Legs').kind, 'machine');
  assert.equal(inferProfile('Flat Barbell Bench Press', 'Chest').kind, 'heavy');
  assert.equal(inferProfile('T-Bar Row', 'Back').kind, 'compound');
  assert.equal(inferProfile('Something Odd', 'Biceps').kind, 'isolation');
  assert.equal(inferProfile('Bulgarian Split Squat', 'Legs').kind, 'compound');
  assert.equal(inferProfile('Incline Dumbbell Curl', 'Biceps').kind, 'isolation');
  assert.equal(inferProfile('Calf Machine Shrug', 'Back').kind, 'machine');
  assert.equal(inferProfile('Incline Dumbbell Bench Press', 'Chest').kind, 'heavy');
  assert.equal(inferProfile('Dumbbell Shoulder Press', 'Shoulders').kind, 'heavy');
  assert.equal(inferProfile('Crunch', 'Abs').kind, 'trunk');
});

test('anchoring covers current reps without a surprise weight step', () => {
  assert.deepEqual(anchorRange({ repMin: 8, repMax: 12 }, [12, 12]), { repMin: 8, repMax: 12 }); // RDL as compound
  assert.deepEqual(anchorRange({ repMin: 6, repMax: 10 }, [12, 12]), { repMin: 8, repMax: 12 }); // heavy at 12s
  assert.deepEqual(anchorRange({ repMin: 6, repMax: 10 }, [6, 5]), { repMin: 6, repMax: 10 });
  assert.deepEqual(anchorRange({ repMin: 12, repMax: 20 }, [13, 10]), { repMin: 12, repMax: 20 });
  assert.deepEqual(anchorRange({ repMin: 8, repMax: 15 }, [12, 12]), { repMin: 8, repMax: 15 });
});
