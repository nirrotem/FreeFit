import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCsvRecords } from '../csv.ts';
import { planForDay, progressedFromRuns, targetSetOwners, varietyFromRuns } from '../restore.ts';

test('a target set goes with the exercise row just before it, even when two blocks share a template name', () => {
  // An export from before set rows named their block: two "Push" templates, same exercise, same slot.
  const records = parseCsvRecords(
    [
      'record,name,parent,position,schedule,set_no',
      'template,Push,,0,Old,',
      'template_exercise,Bench,Push,0,Old,',
      'template_set,Bench,Push,0,,0',
      'template_set,Bench,Push,0,,1',
      'template,Push,,0,New,',
      'template_exercise,Bench,Push,0,New,',
      'template_set,Bench,Push,0,,0',
    ].join('\n'),
  );
  const owners = targetSetOwners(records);
  assert.equal(owners.get(2), 1);
  assert.equal(owners.get(3), 1);
  assert.equal(owners.get(6), 5);
});

test('a set row that names its block is matched in that block', () => {
  const records = parseCsvRecords(
    [
      'record,name,parent,position,schedule,set_no',
      'template_exercise,Bench,Push,0,Old,',
      'template_exercise,Bench,Push,0,New,',
      'template_set,Bench,Push,0,Old,0',
      'template_set,bench,PUSH,0,new,0',
    ].join('\n'),
  );
  const owners = targetSetOwners(records);
  assert.equal(owners.get(2), 0);
  assert.equal(owners.get(3), 1);
});

test('a set with no exercise row before it is left for a lookup', () => {
  const records = parseCsvRecords(['record,name,parent,position,schedule,set_no', 'template_set,Bench,Push,0,,0', 'template_exercise,Bench,Push,0,A,'].join('\n'));
  assert.equal(targetSetOwners(records).has(0), false);
});

const plan = (id, scheduleId, items) => ({ id, scheduleId, items: new Set(items) });

test("a day goes to the active block's plan when it has anything in common with it", () => {
  const old = plan(1, 10, ['bench', 'cable fly', 'pushdown']);
  const current = plan(2, 20, ['bench', 'dips']);
  // More in common with the old block, but the active one is what's being trained now.
  assert.equal(planForDay([old, current], 20, ['bench', 'cable fly', 'pushdown']), 2);
  assert.equal(planForDay([old, current], 20, []), 2);
});

test('a day with nothing in common with the active plan goes to the plan it shares most with', () => {
  const a = plan(1, 10, ['squat']);
  const b = plan(2, 11, ['bench', 'cable fly']);
  const current = plan(3, 20, ['deadlift']);
  assert.equal(planForDay([a, b, current], 20, ['bench', 'cable fly']), 2);
  // No active block among them: most in common, then the earlier.
  assert.equal(planForDay([a, b], 99, ['squat']), 1);
  assert.equal(planForDay([a, b], 99, ['row']), 1);
  assert.equal(planForDay([], 20, ['row']), null);
});

test('progression counts every run but the newest as already applied', () => {
  assert.equal(progressedFromRuns([]), null);
  assert.equal(progressedFromRuns(['2026-12-04']), null);
  assert.equal(progressedFromRuns(['2026-12-04', '2026-12-01', '2026-11-28']), '2026-12-01');
});

test("an exercise's variety count starts at its latest unbroken stretch of runs", () => {
  const runs = ['2026-11-01', '2026-11-08', '2026-11-15', '2026-11-22', '2026-11-29'];
  // In every run since the template started.
  assert.equal(varietyFromRuns(runs, new Set(runs)), 0);
  // Swapped in on the fourth run.
  assert.equal(varietyFromRuns(runs, new Set(['2026-11-01', '2026-11-22', '2026-11-29'])), 3);
  // Not run yet (added after the last run): counts from now.
  assert.equal(varietyFromRuns(runs, new Set()), 5);
  assert.equal(varietyFromRuns([], new Set()), 0);
});
