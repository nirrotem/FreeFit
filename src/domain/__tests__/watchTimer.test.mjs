import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { WATCH_PROTOCOL, WATCH_STOP, watchTimer } from '../watchTimer.ts';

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

test('the phone, its native half and the watch app agree on the app id and the format', () => {
  const id = /WATCH_APP_ID = '([^']+)'/.exec(file('src/watch/garmin.ts'))[1];
  assert.ok(file('watch/manifest.xml').includes(`id="${id}"`));
  assert.ok(file('watch/source/TimerModel.mc').includes(`PROTOCOL = ${WATCH_PROTOCOL};`));
  const link = file('modules/garmin-watch/android/src/main/java/com/nirrotem/freefit/garmin/GarminLink.kt');
  assert.ok(link.includes(`mapOf("v" to ${WATCH_STOP.v}, "stop" to ${WATCH_STOP.stop})`));
});
