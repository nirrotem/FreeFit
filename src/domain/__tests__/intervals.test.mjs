import test from 'node:test';
import assert from 'node:assert/strict';
import {
  agoLabel,
  authHeader,
  base64,
  hrSeries,
  isUnavailable,
  movingClock,
  normaliseAthleteId,
  parseStreams,
  routeFromStreams,
  sportForType,
  splitsFromStreams,
  summaryFromActivity,
  syncOldest,
} from '../intervals.ts';
import { activityLabel, caloriesFor, isActivitySport, labelOf } from '../run.ts';

const ACTIVITY = {
  id: 'i12345678',
  type: 'Run',
  name: 'Morning Run',
  source: 'GARMIN_CONNECT',
  start_date: '2026-12-06T05:30:00Z',
  start_date_local: '2026-12-06T07:30:00',
  moving_time: 1800,
  elapsed_time: 1900,
  distance: 6012.4,
  total_elevation_gain: 41.2,
  average_heartrate: 151.6,
  max_heartrate: 178,
  calories: 455,
  icu_training_load: 58.4,
  icu_hr_zone_times: [60, 300, 900, 420, 120, 0, 0],
  device_name: 'Garmin Forerunner 265',
};

test('activity types land on the right tab, and strength stays out', () => {
  assert.equal(sportForType('Run'), 'run');
  assert.equal(sportForType('TrailRun'), 'run');
  assert.equal(sportForType('VirtualRun'), 'run', 'a treadmill run is still a run');
  assert.equal(sportForType('VirtualRide'), 'ride');
  assert.equal(sportForType('GravelRide'), 'ride');
  assert.equal(sportForType('Walk'), 'cardio');
  assert.equal(sportForType('Elliptical'), 'cardio');
  assert.equal(sportForType('HighIntensityIntervalTraining'), 'cardio');
  assert.equal(sportForType('WeightTraining'), null, 'lifting is logged on the Workout tab');
  assert.equal(sportForType('Pilates'), null);
  assert.equal(sportForType(undefined), 'cardio');
});

test('yoga is its own thing, also when only its name says so', () => {
  assert.equal(sportForType('Yoga'), 'yoga');
  assert.equal(sportForType('Workout', 'Morning Yoga'), 'yoga', 'a hand-made watch profile arrives as a plain Workout');
  assert.equal(sportForType('Other', 'יוגה'), 'yoga');
  assert.equal(sportForType(null, 'Yoga'), 'yoga');
  assert.equal(sportForType('Workout', 'Circuit'), 'cardio');
  assert.equal(sportForType('Run', 'Run to yoga'), 'run', 'a type that says what it was wins over the name');
  assert.equal(sportForType('WeightTraining', 'Yoga and weights'), null);
  assert.equal(labelOf('yoga', 'Yoga'), 'Yoga');
  assert.equal(isActivitySport('yoga'), true);
});

test('a yoga session keeps its time and heart rate, and no distance', () => {
  const s = summaryFromActivity({
    id: 'i77',
    type: 'Yoga',
    name: 'Yoga',
    start_date: '2026-12-28T06:00:00Z',
    start_date_local: '2026-12-28T07:00:00',
    moving_time: 0,
    elapsed_time: 2700,
    distance: 35,
    total_elevation_gain: 3,
    average_heartrate: 91.6,
    max_heartrate: 118,
    calories: 140,
  });
  assert.equal(s.sport, 'yoga');
  assert.equal(s.date, '2026-12-28');
  assert.equal(s.activeS, 2700, 'no moving time on the mat: the whole session counts');
  assert.equal(s.distanceM, 0);
  assert.equal(s.ascentM, 0);
  assert.equal(s.avgHr, 92);
});

test('activity types read as words', () => {
  assert.equal(activityLabel('StairStepper'), 'Stair stepper');
  assert.equal(activityLabel('OpenWaterSwim'), 'Open water swim');
  assert.equal(activityLabel('Elliptical'), 'Elliptical');
  assert.equal(activityLabel('HighIntensityIntervalTraining'), 'HIIT');
  assert.equal(activityLabel(null), 'Cardio');
  assert.equal(labelOf('run', 'TrailRun'), 'Run', 'runs and rides keep the app’s own name');
  assert.equal(labelOf('cardio', 'Walk'), 'Walk');
});

test('a Garmin run becomes a row of runs, on the day it was run locally', () => {
  const s = summaryFromActivity(ACTIVITY);
  assert.deepEqual(s, {
    externalId: 'i12345678',
    sport: 'run',
    activityType: 'Run',
    name: 'Morning Run',
    date: '2026-12-06',
    startedAt: '2026-12-06T05:30:00.000Z',
    finishedAt: '2026-12-06T06:01:40.000Z',
    activeS: 1800,
    distanceM: 6012.4,
    ascentM: 41.2,
    avgHr: 152,
    maxHr: 178,
    calories: 455,
    load: 58,
    hrZones: [60, 300, 900, 420, 120, 0, 0],
    device: 'Garmin Forerunner 265',
  });
});

test('a late-night run belongs to the local day, not the UTC one', () => {
  const s = summaryFromActivity({ ...ACTIVITY, start_date: '2026-12-06T22:30:00Z', start_date_local: '2026-12-07T00:30:00' });
  assert.equal(s.date, '2026-12-07');
});

test('an elliptical session with no distance and no heart rate still imports', () => {
  const s = summaryFromActivity({ id: 99, type: 'Elliptical', start_date_local: '2026-12-05T18:00:00', moving_time: 2400 });
  assert.equal(s.sport, 'cardio');
  assert.equal(s.externalId, '99');
  assert.equal(s.distanceM, 0);
  assert.equal(s.activeS, 2400);
  assert.equal(s.avgHr, null);
  assert.deepEqual(s.hrZones, []);
  assert.equal(s.name, null);
});

test('Strava stubs and strength are not imported', () => {
  const stub = { id: 'i1', type: 'Run', source: 'STRAVA', start_date_local: '2026-12-01T07:00:00' };
  assert.equal(isUnavailable(stub), true);
  assert.equal(summaryFromActivity(stub), null);
  assert.equal(isUnavailable({ id: 'i2', type: 'Run', start_date_local: '2026-12-01T07:00:00' }), true, 'no numbers at all');
  assert.equal(isUnavailable(ACTIVITY), false);
  assert.equal(summaryFromActivity({ ...ACTIVITY, type: 'WeightTraining' }), null);
  assert.equal(summaryFromActivity({ ...ACTIVITY, start_date: null, start_date_local: null }), null);
});

test('streams: latlng arrives as latitudes in data and longitudes in data2', () => {
  const s = parseStreams([
    { type: 'time', data: [0, 1, 2] },
    { type: 'latlng', data: [32.1, 32.2, 32.3], data2: [34.8, 34.9, 35.0] },
    { type: 'heartrate', data: [120, 121, 122] },
  ]);
  assert.deepEqual(s.lat, [32.1, 32.2, 32.3]);
  assert.deepEqual(s.lon, [34.8, 34.9, 35.0]);
  assert.deepEqual(s.distance, [], 'a missing stream is empty');
  const pairs = parseStreams([{ type: 'latlng', data: [[1, 2], null, [3, 4]] }]);
  assert.deepEqual(pairs.lat, [1, null, 3]);
  assert.deepEqual(pairs.lon, [2, null, 4]);
  assert.deepEqual(parseStreams(null).time, []);
});

test('the moving clock stops at the lights and over an auto-pause gap', () => {
  // 3 m/s for 10 s, stood still for 5 s, a 60 s auto-pause gap, then 3 m/s again.
  const time = [0, 10, 15, 75, 85];
  const distance = [0, 30, 30, 30, 60];
  assert.deepEqual(movingClock(time, distance), [0, 10, 10, 10, 20]);
  assert.deepEqual(movingClock([0, 5, 10], []), [0, 5, 10], 'no distance: the plain clock');
});

test('kilometre splits interpolate between samples and drop the last part-kilometre', () => {
  // A steady 5:00/km for 2.5 km, sampled every 10 s.
  const time = [];
  const distance = [];
  for (let t = 0; t <= 750; t += 10) {
    time.push(t);
    distance.push((t / 300) * 1000);
  }
  const clock = movingClock(time, distance);
  assert.deepEqual(splitsFromStreams(clock, distance), [300, 300]);
  // A 20 s stop mid-way through the second kilometre isn't part of it.
  const t2 = [0, 300, 450, 470, 620];
  const d2 = [0, 1000, 1500, 1500, 2000];
  assert.deepEqual(splitsFromStreams(movingClock(t2, d2), d2), [300, 300]);
  assert.deepEqual(splitsFromStreams([], []), []);
});

test('the route is thinned to a fix every few metres and keeps its last one', () => {
  const M = 1 / 111_195;
  const lat = [];
  const lon = [];
  const time = [];
  for (let i = 0; i <= 20; i++) {
    lat.push(32 + i * M); // a metre a second
    lon.push(34.8);
    time.push(i);
  }
  lat.splice(3, 1, null); // a dropout
  const streams = { time, distance: [], lat, lon, heartrate: [], altitude: [] };
  const route = routeFromStreams(streams, movingClock(time, []), 1_000_000);
  assert.ok(route.length >= 4 && route.length <= 6, `kept ${route.length}`);
  assert.equal(route[0].t, 1_000_000);
  assert.equal(route[route.length - 1].a, 20_000, 'the finish is always kept');
  assert.ok(route.every((p) => p.seg === 0 && p.lat !== null));
});

test('heart rate is averaged into a chartable number of points', () => {
  const time = [];
  const hr = [];
  for (let t = 0; t < 3600; t++) {
    time.push(t);
    hr.push(t < 1800 ? 140 : 160);
  }
  hr[100] = null;
  const series = hrSeries(time, hr, 60);
  assert.ok(series.length <= 61 && series.length >= 59, `${series.length} points`);
  assert.equal(series[0][1], 140);
  assert.equal(series[series.length - 1][1], 160);
  assert.ok(series.every(([t], i) => i === 0 || t > series[i - 1][0]), 'in time order');
  assert.deepEqual(hrSeries([0, 1], [0, null]), [], 'no heart rate, no chart');
});

test('the API key is sent as basic auth with the user name API_KEY', () => {
  assert.equal(base64('API_KEY:abc123'), Buffer.from('API_KEY:abc123').toString('base64'));
  for (const s of ['', 'a', 'ab', 'abc', 'abcd', 'API_KEY:5x3kq9m2p7w1']) assert.equal(base64(s), Buffer.from(s).toString('base64'), s);
  assert.equal(authHeader(' key \n'), `Basic ${Buffer.from('API_KEY:key').toString('base64')}`, 'a pasted key is trimmed');
});

test('the athlete ID is read however it is pasted', () => {
  assert.equal(normaliseAthleteId(''), '0', 'blank: whoever owns the key');
  assert.equal(normaliseAthleteId(' i123456 '), 'i123456');
  assert.equal(normaliseAthleteId('I123456'), 'i123456');
  assert.equal(normaliseAthleteId('https://intervals.icu/athlete/i123456/activities'), 'i123456');
});

test('each sync looks back a week from the last one, never before the import start', () => {
  assert.equal(syncOldest('2026-09-01', null), '2026-09-01');
  assert.equal(syncOldest('2026-09-01', '2026-12-07'), '2026-11-30');
  assert.equal(syncOldest('2026-12-05', '2026-12-07'), '2026-12-05');
  assert.equal(syncOldest('2026-02-25', '2026-03-03'), '2026-02-25');
  assert.equal(syncOldest('2026-01-01', '2026-03-03'), '2026-02-24', 'across the end of February');
});

test('sync age reads like a person would say it', () => {
  const now = 1_800_000_000_000;
  assert.equal(agoLabel(now - 20_000, now), 'just now');
  assert.equal(agoLabel(now - 5 * 60_000, now), '5 min ago');
  assert.equal(agoLabel(now - 3 * 3_600_000, now), '3 h ago');
  assert.equal(agoLabel(now - 26 * 3_600_000, now), 'yesterday');
  assert.equal(agoLabel(now - 5 * 86_400_000, now), '5 days ago');
});

test('other cardio has no calorie formula of its own', () => {
  assert.equal(caloriesFor('cardio', 3000, 1_800_000, 70), null);
  assert.equal(caloriesFor('run', 5000, 1_500_000, 70), 350);
});

test('"All" reaches back to 2000; otherwise so many days before today', async () => {
  const { importFrom, ALL_HISTORY_FROM } = await import('../intervals.ts');
  assert.equal(importFrom(0, '2026-12-07'), ALL_HISTORY_FROM);
  assert.equal(ALL_HISTORY_FROM, '2000-01-01');
  assert.equal(importFrom(90, '2026-12-07'), '2026-09-08');
  assert.equal(importFrom(365, '2026-03-01'), '2025-03-01');
});

test('years of history are asked for a year at a time, newest first, with no gaps or overlaps', async () => {
  const { yearWindows } = await import('../intervals.ts');
  assert.deepEqual(yearWindows('2026-12-01', '2026-12-08'), [['2026-12-01', '2026-12-08']], 'a week is one window');
  const w = yearWindows('2000-01-01', '2026-12-08');
  assert.equal(w[0][1], '2026-12-08', 'newest first');
  assert.equal(w[w.length - 1][0], '2000-01-01', 'reaches the start exactly');
  assert.ok(w.length >= 27 && w.length <= 28, `${w.length} windows`);
  const day = (s) => Date.parse(`${s}T00:00:00Z`);
  for (let i = 0; i < w.length; i++) {
    const [o, n] = w[i];
    assert.ok(o <= n, `window ${i} is in order`);
    assert.ok((day(n) - day(o)) / 86_400_000 <= 364, `window ${i} is at most a year`);
    if (i > 0) assert.equal((day(w[i - 1][0]) - day(n)) / 86_400_000, 1, `window ${i} ends the day before the next one starts`);
  }
  assert.deepEqual(yearWindows('2026-12-08', '2026-12-01'), [], 'an empty range asks for nothing');
});
