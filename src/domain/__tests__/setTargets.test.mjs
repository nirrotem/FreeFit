import test from 'node:test';
import assert from 'node:assert/strict';
import { compareToTarget, isBelowTarget, pushedTarget, syncTarget } from '../setTargets.ts';

const t = (weight, reps) => ({ weight, reps });

test('a set that matches its target is met: nothing to push, no cross', () => {
  assert.equal(compareToTarget(t(60, 10), t(60, 10)), 'met');
  assert.equal(pushedTarget(t(60, 10), t(60, 10)), null);
  assert.equal(isBelowTarget(t(60, 10), t(60, 10)), false);
});

test('more weight or more reps beats the target and pushes both values', () => {
  assert.deepEqual(pushedTarget(t(62.5, 10), t(60, 10)), { weight: 62.5, reps: 10 });
  assert.deepEqual(pushedTarget(t(60, 12), t(60, 10)), { weight: 60, reps: 12 });
  assert.deepEqual(pushedTarget(t(62.5, 12), t(60, 10)), { weight: 62.5, reps: 12 });
});

test('falling short on either field is below target: no push, cross shown', () => {
  assert.equal(compareToTarget(t(60, 8), t(60, 10)), 'below');
  assert.equal(compareToTarget(t(55, 10), t(60, 10)), 'below');
  assert.equal(pushedTarget(t(60, 8), t(60, 10)), null);
  assert.equal(isBelowTarget(t(55, 10), t(60, 10)), true);
});

test('more weight with fewer reps is a step up: it beats the target and becomes the new one', () => {
  assert.equal(compareToTarget(t(65, 8), t(60, 10)), 'beaten');
  assert.deepEqual(pushedTarget(t(65, 8), t(60, 10)), { weight: 65, reps: 8 });
  assert.equal(isBelowTarget(t(65, 8), t(60, 10)), false);
  // A heavier set needs at least one rep to count.
  assert.equal(compareToTarget(t(65, 0), t(60, 10)), 'below');
});

test('raising the weight and then lowering the reps on the steppers keeps the template on the new numbers', () => {
  // 60×10 target: weight + to 62.5 (pushes 62.5×10), then reps − to 8 (still heavier than 60×10).
  const { live, prior } = replay(t(60, 10), t(60, 10), [t(62.5, 10), t(62.5, 9), t(62.5, 8)]);
  assert.deepEqual(live, t(62.5, 8));
  assert.deepEqual(prior, t(60, 10));
  // ...and taking the weight back down to 60 with 8 reps is short again: the template goes back.
  const back = replay(t(60, 10), t(60, 10), [t(62.5, 10), t(62.5, 8), t(60, 8)]);
  assert.deepEqual(back.live, t(60, 10));
});

test('a set with no target (ad-hoc) is neither pushed nor crossed', () => {
  assert.equal(compareToTarget(t(60, 10), null), 'ad-hoc');
  assert.equal(pushedTarget(t(60, 10), null), null);
  assert.equal(isBelowTarget(t(1, 1), null), false);
});

test('float weights within a gram count as equal', () => {
  assert.equal(compareToTarget(t(21.2500001, 12), t(21.25, 12)), 'met');
  assert.equal(compareToTarget(t(21.2499999, 12), t(21.25, 12)), 'met');
});

/** Replays stepper presses on one set the way updateSet does, returning the template's target. */
function replay(start, target, edits) {
  let set = start;
  let live = target;
  let prior = null;
  for (const next of edits) {
    const r = syncTarget(next, set, live, prior);
    if (r.write) live = r.write;
    prior = r.prior;
    set = next;
  }
  return { live, prior };
}

test('beating a target pushes it and remembers what it replaced', () => {
  assert.deepEqual(syncTarget(t(62.5, 10), t(60, 10), t(60, 10), null), { write: t(62.5, 10), prior: t(60, 10) });
});

test('one tap too many and back again leaves the template where it was', () => {
  const r = replay(t(60, 10), t(60, 10), [t(60, 11), t(60, 10)]);
  assert.deepEqual(r.live, t(60, 10));
  assert.equal(r.prior, null);
});

test('stepping up past the target then settling below it restores the original target', () => {
  // 0 x 6 stepped to 10 kg, reps to 7, then reps down to 5 and the weight back to 0.
  const r = replay(t(0, 6), t(0, 6), [t(2.5, 6), t(5, 6), t(7.5, 6), t(10, 6), t(10, 7), t(10, 6), t(10, 5), t(5, 5), t(0, 5)]);
  assert.deepEqual(r.live, t(0, 6));
  assert.equal(compareToTarget(t(0, 5), r.live), 'below');
});

test('the same steps stopping at 10 kg × 5 keep it: heavier with fewer reps is the new target', () => {
  const r = replay(t(0, 6), t(0, 6), [t(2.5, 6), t(5, 6), t(7.5, 6), t(10, 6), t(10, 7), t(10, 6), t(10, 5)]);
  assert.deepEqual(r.live, t(10, 5));
  assert.deepEqual(r.prior, t(0, 6));
});

test('settling on a smaller beat still pushes, against the original target', () => {
  const r = replay(t(60, 10), t(60, 10), [t(60, 12), t(60, 11)]);
  assert.deepEqual(r.live, t(60, 11));
  assert.deepEqual(r.prior, t(60, 10));
});

test('a template changed elsewhere since the push is no longer the set\'s to restore', () => {
  // Pushed to 60 x 12, then the template was hand edited to 70 x 8.
  assert.deepEqual(syncTarget(t(60, 9), t(60, 12), t(70, 8), t(60, 10)), { write: null, prior: null });
  // and a beat is judged against the hand edit, not the old number
  assert.deepEqual(syncTarget(t(72.5, 8), t(60, 12), t(70, 8), t(60, 10)), { write: t(72.5, 8), prior: t(70, 8) });
});

test('a set below its target with nothing pushed changes nothing', () => {
  assert.deepEqual(syncTarget(t(60, 8), t(60, 10), t(60, 10), null), { write: null, prior: null });
});

test('ad-hoc sets never touch a template', () => {
  assert.deepEqual(syncTarget(t(60, 12), t(60, 10), null, null), { write: null, prior: null });
});
