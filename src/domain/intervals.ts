/**
 * Cardio imported from intervals.icu: what its API sends, turned into rows of `runs`. Pure and
 * unit-tested; the network and the database are in `intervals/sync.ts`.
 *
 * A Garmin (or any watch) uploads to intervals.icu, intervals.icu hands the activities to us. We
 * keep the summary it computed (time, distance, climb, heart rate, zones, load, calories) and,
 * from the activity's streams, the route, the kilometre splits and a heart-rate trace.
 */
// Types only: this file is loaded on its own by the tests, so it imports no values.
import type { ActivitySport, RunPoint } from './run';

export const API_BASE = 'https://intervals.icu/api/v1';

/** The fields of an intervals.icu activity we use. Everything may be missing. */
export type IcuActivity = {
  id: string | number;
  type?: string | null;
  name?: string | null;
  source?: string | null;
  start_date?: string | null;
  start_date_local?: string | null;
  moving_time?: number | null;
  elapsed_time?: number | null;
  distance?: number | null;
  total_elevation_gain?: number | null;
  average_heartrate?: number | null;
  max_heartrate?: number | null;
  calories?: number | null;
  icu_training_load?: number | null;
  icu_hr_zone_times?: (number | null)[] | null;
  device_name?: string | null;
};

/** One stream of an activity: `latlng` puts latitudes in `data` and longitudes in `data2`. */
export type IcuStream = { type: string; data?: (number | null)[] | null; data2?: (number | null)[] | null };

// --- what kind of activity --------------------------------------------------------------------

const RUN_TYPES = new Set(['Run', 'TrailRun', 'VirtualRun']);
const RIDE_TYPES = new Set(['Ride', 'VirtualRide', 'GravelRide', 'MountainBikeRide', 'EBikeRide', 'EMountainBikeRide', 'TrackRide', 'Velomobile', 'Handcycle']);
/** Logged on the app's own tabs already (strength), or not training at all. */
const SKIPPED_TYPES = new Set(['WeightTraining', 'Pilates', 'Transition']);
/** Types that say nothing about what was done, so the name gets a say. */
const VAGUE_TYPES = new Set(['Workout', 'Other']);
const YOGA_NAME = /yoga|יוגה/i;

/**
 * Where an activity type goes: a run, a ride, yoga, other cardio, or nowhere (null). A watch's own
 * yoga profile arrives as Yoga; one made by hand arrives as a plain Workout that is only called yoga.
 */
export function sportForType(type: string | null | undefined, name?: string | null): ActivitySport | null {
  if (type === 'Yoga') return 'yoga';
  if ((!type || VAGUE_TYPES.has(type)) && name && YOGA_NAME.test(name)) return 'yoga';
  if (!type) return 'cardio';
  if (RUN_TYPES.has(type)) return 'run';
  if (RIDE_TYPES.has(type)) return 'ride';
  if (SKIPPED_TYPES.has(type)) return null;
  return 'cardio';
}

/**
 * intervals.icu may not pass on what Strava sent it (Strava's terms), so those come through as a
 * bare stub with no numbers at all. They can't be imported; the person is told why.
 */
export function isUnavailable(a: IcuActivity): boolean {
  if (String(a.source ?? '').toUpperCase() === 'STRAVA') return true;
  return !a.moving_time && !a.elapsed_time && !a.distance;
}

// --- the summary ------------------------------------------------------------------------------

export type ImportedSummary = {
  externalId: string;
  sport: ActivitySport;
  activityType: string | null;
  name: string | null;
  date: string;
  startedAt: string;
  finishedAt: string;
  activeS: number;
  distanceM: number;
  ascentM: number;
  avgHr: number | null;
  maxHr: number | null;
  calories: number | null;
  load: number | null;
  hrZones: number[];
  device: string | null;
};

const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const pos = (x: unknown): number | null => {
  const n = num(x);
  return n !== null && n > 0 ? n : null;
};

/**
 * The row an activity becomes, or null when it isn't one to import (a skipped type, a Strava
 * stub, no start time). The day is the one on the athlete's own clock where it was done.
 */
export function summaryFromActivity(a: IcuActivity): ImportedSummary | null {
  const sport = sportForType(a.type, a.name);
  if (!sport || isUnavailable(a)) return null;
  const local = a.start_date_local ?? null;
  const startMs = a.start_date ? Date.parse(a.start_date) : local ? Date.parse(local) : NaN;
  if (!Number.isFinite(startMs)) return null;
  const date = local && /^\d{4}-\d{2}-\d{2}/.test(local) ? local.slice(0, 10) : new Date(startMs).toISOString().slice(0, 10);
  const elapsed = pos(a.elapsed_time) ?? pos(a.moving_time) ?? 0;
  const moving = pos(a.moving_time) ?? elapsed;
  const zones = Array.isArray(a.icu_hr_zone_times) ? a.icu_hr_zone_times.map((s) => Math.max(0, Math.round(num(s) ?? 0))) : [];
  return {
    externalId: String(a.id),
    sport,
    activityType: a.type ?? null,
    name: a.name?.trim() || null,
    date,
    startedAt: new Date(startMs).toISOString(),
    finishedAt: new Date(startMs + elapsed * 1000).toISOString(),
    activeS: Math.round(moving),
    // Yoga goes nowhere: whatever distance a watch adds up on the mat is noise.
    distanceM: sport === 'yoga' ? 0 : (pos(a.distance) ?? 0),
    ascentM: sport === 'yoga' ? 0 : (pos(a.total_elevation_gain) ?? 0),
    avgHr: pos(a.average_heartrate) === null ? null : Math.round(a.average_heartrate!),
    maxHr: pos(a.max_heartrate) === null ? null : Math.round(a.max_heartrate!),
    calories: pos(a.calories) === null ? null : Math.round(a.calories!),
    load: pos(a.icu_training_load) === null ? null : Math.round(a.icu_training_load!),
    hrZones: zones.some((s) => s > 0) ? zones : [],
    device: a.device_name?.trim() || null,
  };
}

// --- the streams ------------------------------------------------------------------------------

/** Great-circle metres (the same sum as `haversine` in run.ts, kept here so this file stands alone). */
function metres(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export type Streams = {
  time: (number | null)[];
  distance: (number | null)[];
  lat: (number | null)[];
  lon: (number | null)[];
  heartrate: (number | null)[];
  altitude: (number | null)[];
};

/** The streams by name; a missing one is empty. */
export function parseStreams(raw: unknown): Streams {
  const list = Array.isArray(raw) ? (raw as IcuStream[]) : [];
  const get = (type: string) => list.find((s) => s && s.type === type);
  const arr = (x: unknown) => (Array.isArray(x) ? (x as (number | null)[]) : []);
  const latlng = get('latlng');
  let lat = arr(latlng?.data);
  let lon = arr(latlng?.data2);
  // Some clients send pairs instead: [[lat, lon], …].
  if (lon.length === 0 && lat.length > 0 && Array.isArray(lat[0])) {
    const pairs = lat as unknown as ([number, number] | null)[];
    lat = pairs.map((p) => (p ? p[0] : null));
    lon = pairs.map((p) => (p ? p[1] : null));
  }
  return {
    time: arr(get('time')?.data),
    distance: arr(get('distance')?.data),
    lat,
    lon,
    heartrate: arr(get('heartrate')?.data),
    altitude: arr(get('altitude')?.data),
  };
}

/** Slower than this between two samples is standing still (a red light, an auto-pause gap). */
const MOVING_MS = 0.5;

/**
 * Moving time at each sample, in seconds: the clock only runs while the distance is going up at
 * walking pace or better, so a stop at the lights (or a watch's auto-pause gap) isn't counted,
 * the way the phone's own recording counts it. Without a distance stream it is just the clock.
 */
export function movingClock(time: (number | null)[], distance: (number | null)[]): number[] {
  const out: number[] = [];
  let clock = 0;
  for (let i = 0; i < time.length; i++) {
    if (i > 0) {
      const dt = (time[i] ?? 0) - (time[i - 1] ?? 0);
      if (dt > 0) {
        const d1 = distance[i];
        const d0 = distance[i - 1];
        const moving = distance.length === 0 || (d1 != null && d0 != null && (d1 - d0) / dt >= MOVING_MS);
        if (moving) clock += dt;
      }
    }
    out.push(clock);
  }
  return out;
}

/**
 * Seconds each whole kilometre took, from the distance stream and the moving clock, interpolated
 * between the samples either side of each kilometre mark. A last part-kilometre is left out.
 */
export function splitsFromStreams(clock: number[], distance: (number | null)[]): number[] {
  const marks: number[] = [];
  let prevD: number | null = null;
  let prevC = 0;
  for (let i = 0; i < Math.min(clock.length, distance.length); i++) {
    const d = distance[i];
    if (d == null) continue;
    if (prevD !== null && d > prevD) {
      while (d + 0.5 >= (marks.length + 1) * 1000) {
        const target = (marks.length + 1) * 1000;
        const f = Math.min(1, Math.max(0, (target - prevD) / (d - prevD)));
        marks.push(prevC + (clock[i] - prevC) * f);
      }
    }
    prevD = d;
    prevC = clock[i];
  }
  return marks.map((s, i) => Math.round(s - (i === 0 ? 0 : marks[i - 1])));
}

/**
 * The route as the app stores a recorded one, thinned to a fix every few metres (a watch logs
 * every second, which is far more than a map line needs).
 */
export function routeFromStreams(s: Streams, clock: number[], startedAtMs: number, everyM = 5): RunPoint[] {
  const out: RunPoint[] = [];
  const n = Math.min(s.lat.length, s.lon.length);
  let lastKept: RunPoint | null = null;
  let last: RunPoint | null = null;
  for (let i = 0; i < n; i++) {
    const lat = s.lat[i];
    const lon = s.lon[i];
    if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) continue;
    const t = s.time[i] ?? i;
    const p: RunPoint = { lat, lon, t: startedAtMs + t * 1000, a: Math.round((clock[i] ?? t) * 1000), seg: 0, alt: s.altitude[i] ?? null };
    last = p;
    if (!lastKept || metres(lastKept, p) >= everyM) {
      out.push(p);
      lastKept = p;
    }
  }
  if (last && last !== lastKept) out.push(last);
  return out;
}

/**
 * Heart rate over the activity, averaged into at most `maxPoints` buckets (a chart can't show
 * 3,600 samples, and doesn't need to): [seconds from the start, bpm].
 */
export function hrSeries(time: (number | null)[], hr: (number | null)[], maxPoints = 80): [number, number][] {
  const samples: [number, number][] = [];
  for (let i = 0; i < Math.min(time.length, hr.length); i++) {
    const t = time[i];
    const h = hr[i];
    if (t != null && h != null && h > 0) samples.push([t, h]);
  }
  if (samples.length === 0) return [];
  const span = samples[samples.length - 1][0] - samples[0][0];
  const bucket = Math.max(10, Math.ceil(span / maxPoints));
  const out: [number, number][] = [];
  let start = samples[0][0];
  let sumT = 0;
  let sumH = 0;
  let count = 0;
  const flush = () => {
    if (count > 0) out.push([Math.round(sumT / count), Math.round(sumH / count)]);
    sumT = 0;
    sumH = 0;
    count = 0;
  };
  for (const [t, h] of samples) {
    if (t >= start + bucket) {
      flush();
      start += Math.floor((t - start) / bucket) * bucket;
    }
    sumT += t;
    sumH += h;
    count++;
  }
  flush();
  return out;
}

// --- talking to the API -----------------------------------------------------------------------

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Base64 of an ASCII string (an API key is plain ASCII). */
export function base64(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i += 3) {
    const a = text.charCodeAt(i);
    const b = i + 1 < text.length ? text.charCodeAt(i + 1) : NaN;
    const c = i + 2 < text.length ? text.charCodeAt(i + 2) : NaN;
    const n = (a << 16) | ((b || 0) << 8) | (c || 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (Number.isNaN(b) ? '=' : B64[(n >> 6) & 63]) + (Number.isNaN(c) ? '=' : B64[n & 63]);
  }
  return out;
}

/** intervals.icu's personal API keys are HTTP basic auth with the literal user name API_KEY. */
export const authHeader = (apiKey: string) => `Basic ${base64(`API_KEY:${apiKey.trim()}`)}`;

/** An athlete id as typed: "i12345", "12345" or a pasted URL. Blank means "whoever the key is" (0). */
export function normaliseAthleteId(text: string): string {
  const t = text.trim();
  if (!t) return '0';
  const m = t.match(/i?\d+/i);
  return m ? m[0].toLowerCase() : t;
}

/**
 * The first day to ask for: the import's start the first time, and after that a week before the
 * last sync, so an activity uploaded late (or edited since) still comes through.
 */
export function syncOldest(from: string, lastSyncedDay: string | null): string {
  if (!lastSyncedDay) return from;
  const d = new Date(`${lastSyncedDay}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 7);
  const back = d.toISOString().slice(0, 10);
  return back > from ? back : from;
}

/** "Everything" reaches back to here: older than any watch history worth having. */
export const ALL_HISTORY_FROM = '2000-01-01';

/** The first day an import reaches back to: `days` before today, or everything when it is 0. */
export function importFrom(days: number, today: string): string {
  if (!(days > 0)) return ALL_HISTORY_FROM;
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/**
 * A long range cut into windows of at most a year, newest first: years of history are asked
 * for a year at a time rather than in one enormous answer, and the recent ones arrive first.
 * Each window is [oldest, newest], inclusive, and they don't overlap.
 */
export function yearWindows(oldest: string, newest: string): [string, string][] {
  const out: [string, string][] = [];
  const day = (s: string) => new Date(`${s}T00:00:00Z`);
  const key = (d: Date) => d.toISOString().slice(0, 10);
  let end = day(newest);
  const stop = day(oldest);
  while (end >= stop) {
    const start = new Date(end);
    start.setUTCDate(start.getUTCDate() - 364);
    out.push([key(start < stop ? stop : start), key(end)]);
    end = new Date(start);
    end.setUTCDate(end.getUTCDate() - 1);
  }
  return out;
}

/** "just now", "5 min ago", "3 h ago", "2 days ago". */
export function agoLabel(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}
