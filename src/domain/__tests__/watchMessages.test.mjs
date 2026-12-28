import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  describeSet,
  readWatchMessage,
  WATCH_PLAN_PROTOCOL,
  WATCH_PROTOCOL,
  watchPlan,
  watchSetId,
  watchStop,
  watchTimer,
} from '../watchMessages.ts';

const START = 1798447253750;
const file = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');

test('a rest timer is one step that buzzes when it ends', () => {
  assert.deepEqual(watchTimer([{ label: 'Rest', seconds: 180, kind: 'single' }], { startedAt: START, done: 'Next exercise' }), {
    v: 1,
    at: 1798447253,
    ms: 750,
    name: '',
    done: 'Next exercise',
    steps: [[180, 0, 1, 'Rest']],
  });
});

test('work and rest rounds keep their order, kind and name', () => {
  const message = watchTimer(
    [
      { label: 'Work · 1/2', seconds: 30, kind: 'work' },
      { label: 'Rest · 1/2', seconds: 15, kind: 'rest' },
      { label: 'Work · 2/2', seconds: 30, kind: 'work' },
    ],
    { startedAt: START, name: 'Bear Crawl' },
  );
  assert.equal(message.name, 'Bear Crawl');
  assert.equal(message.done, 'Time is up');
  assert.deepEqual(message.steps.map((s) => s.slice(0, 2)), [[30, 1], [15, 2], [30, 1]]);
});

test('a spoken lead-in hands over without a buzz', () => {
  const { steps } = watchTimer(
    [
      { label: 'Next: Cobra', seconds: 3, kind: 'rest', silentEnd: true },
      { label: 'Cobra', seconds: 45, kind: 'work' },
    ],
    { startedAt: START },
  );
  assert.deepEqual(steps.map((s) => s[2]), [0, 1]);
});

test('long names are cut, whole characters at a time', () => {
  const [[, , , label]] = watchTimer([{ label: 'Single-arm dumbbell overhead triceps extension', seconds: 60 }], { startedAt: START }).steps;
  assert.equal(label, 'Single-arm dumbbell overhea…');
  assert.equal([...label].length, 28);
});

test('every number is whole and fits the 32 bits the watch counts in', () => {
  const message = watchTimer([{ label: 'Rest', seconds: 89.6 }, { label: 'x', seconds: 0 }], { startedAt: START + 0.4 });
  assert.deepEqual(message.steps, [[90, 0, 1, 'Rest']]);
  for (const n of [message.at, message.ms, ...message.steps[0].slice(0, 3)]) assert.ok(Number.isInteger(n) && n < 2 ** 31, String(n));
});

test('a rest and a timed set say what they are; a stop says when', () => {
  const segment = [{ label: 'Rest', seconds: 90 }];
  assert.equal(watchTimer(segment, { startedAt: START, rest: true }).rest, 1);
  assert.ok(!('rest' in watchTimer(segment, { startedAt: START, rest: false })));
  assert.equal(watchTimer(segment, { startedAt: START, set: -31 }).set, -31);
  assert.deepEqual(watchStop(START), { v: 1, stop: 1, at: 1798447253 });
});

const rests = { rest: 180, superset: 90, final: 120 };
const set = (id, templateSetId, weight, reps, done = false) => ({ id, templateSetId, weight, reps, done });

test('the workout carries every set as the watch shows it', () => {
  const plan = watchPlan(
    [
      { name: 'Bench Press', supersetGroup: null, timed: false, rests, sets: [set(5, 41, 82.5, 8, true), set(6, null, 80, 10)] },
      { name: 'Plank', supersetGroup: 3, timed: true, rests, sets: [set(7, 43, 0, 45)] },
      { name: 'Deadlift', supersetGroup: null, timed: false, test: '1RM test', rests, sets: [set(8, null, 140, 1)] },
    ],
    { date: '2026-12-28', ack: 12, last: 0 },
  );
  assert.deepEqual(plan, {
    v: 2,
    day: 20261228,
    ack: 12,
    last: 0,
    ex: [
      ['Bench Press', 0, 180, 90, 120, [[-41, 1, '82.5 kg × 8', 0], [6, 0, '80 kg × 10', 0]]],
      ['Plank', 3, 180, 90, 120, [[-43, 0, '0:45', 45]]],
      ['1RM test: Deadlift', 0, 180, 90, 120, [[8, 0, '140 kg × 1', 0]]],
    ],
  });
});

test('a max-time test is not run against a clock', () => {
  const plan = watchPlan([{ name: 'Plank', supersetGroup: null, timed: true, test: 'Max time test', rests, sets: [set(7, null, 0, 90)] }], {
    date: '2026-12-28',
    ack: 0,
    last: -1,
  });
  assert.deepEqual(plan.ex[0][5], [[7, 0, '1:30', 0]]);
});

test('a set reads as it does on the phone', () => {
  assert.equal(describeSet({ weight: 22.5, reps: 12 }, false), '22.5 kg × 12');
  assert.equal(describeSet({ weight: 0, reps: 12 }, false), '12 reps');
  assert.equal(describeSet({ weight: 0, reps: 1 }, false), '1 rep');
  assert.equal(describeSet({ weight: 0, reps: 90 }, true), '1:30');
});

test('a set keeps its name on the watch when the day is locked in', () => {
  assert.equal(watchSetId(set(0, 41, 80, 8)), watchSetId(set(977, 41, 80, 8)));
  assert.equal(watchSetId(set(977, null, 80, 8)), 977);
});

test('ticks from the watch are read in the order they were made', () => {
  const message = { v: 2, do: [[1798447301, 0, -41, 1798447301, 0, 20261228], [1798447300, 1, -41, 1798447253, 31, 20261228]] };
  assert.deepEqual(readWatchMessage(message), [
    { id: 1798447300, kind: 'tick', setId: -41, at: 1798447253000, seconds: 31, date: '2026-12-28' },
    { id: 1798447301, kind: 'untick', setId: -41, at: 1798447301000, seconds: null, date: '2026-12-28' },
  ]);
});

test('anything else the watch says is no tick', () => {
  for (const message of [null, undefined, 'hello', { hello: 1 }, { do: 5 }, { do: [null, [1, 2], ['a', 1, 2, 3, 4, 5]] }]) {
    assert.deepEqual(readWatchMessage(message), []);
  }
});

test('the phone, its native half and the watch app agree on the app id and the format', () => {
  const id = /WATCH_APP_ID = '([^']+)'/.exec(file('src/watch/garmin.ts'))[1];
  assert.ok(file('watch/manifest.xml').includes(`id="${id}"`));
  assert.ok(file('watch/source/TimerModel.mc').includes(`PROTOCOL = ${WATCH_PROTOCOL};`));
  assert.ok(file('watch/source/WorkoutModel.mc').includes(`PROTOCOL = ${WATCH_PLAN_PROTOCOL};`));
  // Its own "no timer" and "say hello" go to watch apps of any age, so in the oldest format.
  const link = file('modules/garmin-watch/android/src/main/java/com/nirrotem/freefit/garmin/GarminLink.kt');
  assert.ok(link.includes(`mapOf("v" to ${WATCH_PROTOCOL}, "stop" to 1)`));
  assert.ok(link.includes(`mapOf("v" to ${WATCH_PROTOCOL}, "ask" to 1)`));
});
