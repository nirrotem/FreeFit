/**
 * The arithmetic of a recorded run or ride: distance from GPS fixes, pace or speed, kilometre
 * splits, climb. Pure, unit-tested; the tracker (`run/tracker.ts`) feeds it points and the
 * screens show what comes out.
 *
 * A point carries two clocks. `t` is the wall clock, for ordering and speed checks. `a` is the
 * run's own clock: milliseconds of running so far, which stands still while the run is paused,
 * so pace and splits never count a rest at the lights. `seg` goes up by one on every resume, and
 * distance is only ever measured between points of the same segment: walking back to the start
 * while paused is not part of the run.
 */

/** What is being recorded. Both are stored as rows of `runs`, with the same per-km splits. */
export type Sport = 'run' | 'ride';

/**
 * What a stored row of `runs` can be. On top of what the phone records, cardio imported from
 * intervals.icu that is neither a run nor a ride (a walk, the elliptical, a row, a swim) is kept
 * as 'cardio', with its own type (`activity_type`) saying which. Yoga done with a watch comes the
 * same way but isn't cardio: it has its own mark on the calendar and shows on the Stretching tab.
 */
export type ActivitySport = Sport | 'cardio' | 'yoga';

export const SPORTS: Record<
  ActivitySport,
  {
    label: string;
    noun: string;
    plural: string;
    icon: 'walk' | 'bicycle' | 'pulse' | 'flower';
    /** Faster than this over a few seconds is a GPS jump, not movement. */
    maxSpeedMs: number;
    /** Splits are shown, and read out, every this many whole kilometres. */
    splitKm: number;
  }
> = {
  // About 43 km/h: faster than any runner.
  run: { label: 'Run', noun: 'run', plural: 'runs', icon: 'walk', maxSpeedMs: 12, splitKm: 1 },
  // About 90 km/h: a fast descent, but not a car.
  ride: { label: 'Ride', noun: 'ride', plural: 'rides', icon: 'bicycle', maxSpeedMs: 25, splitKm: 5 },
  // Only ever imported, never recorded here, so the speed limit is never used.
  cardio: { label: 'Cardio', noun: 'session', plural: 'cardio sessions', icon: 'pulse', maxSpeedMs: 25, splitKm: 1 },
  yoga: { label: 'Yoga', noun: 'yoga session', plural: 'yoga sessions', icon: 'flower', maxSpeedMs: 25, splitKm: 1 },
};

/** The sports the phone can record itself, in the order their start buttons are shown. */
export const RECORDABLE: Sport[] = ['run', 'ride'];

export const isSport = (x: unknown): x is Sport => x === 'run' || x === 'ride';
export const isActivitySport = (x: unknown): x is ActivitySport => isSport(x) || x === 'cardio' || x === 'yoga';

const ACTIVITY_LABELS: Record<string, string> = {
  HighIntensityIntervalTraining: 'HIIT',
  EBikeRide: 'E-bike ride',
  EMountainBikeRide: 'E-MTB ride',
  VirtualRun: 'Treadmill run',
  VirtualRide: 'Indoor ride',
  VirtualRow: 'Indoor row',
  Crossfit: 'CrossFit',
  Other: 'Cardio',
};

/** An imported activity type as words: "StairStepper" → "Stair stepper"; a few get a name of their own. */
export function activityLabel(type: string | null | undefined): string {
  if (!type) return 'Cardio';
  if (ACTIVITY_LABELS[type]) return ACTIVITY_LABELS[type];
  const words = type.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** What a stored activity is called in a list: "Run", "Ride", or its own type for other cardio. */
export const labelOf = (sport: ActivitySport, activityType: string | null | undefined) => (sport === 'cardio' ? activityLabel(activityType) : SPORTS[sport].label);

export type RunPoint = {
  lat: number;
  lon: number;
  /** Wall clock, ms since the epoch. */
  t: number;
  /** Running time when the fix was taken, ms (pauses excluded). */
  a: number;
  seg: number;
  alt?: number | null;
  /** Horizontal accuracy in metres, when the device reports it. */
  acc?: number | null;
};

const EARTH_M = 6_371_000;
const rad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance in metres. */
export function haversine(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** A fix vaguer than this is a guess, not a position (indoors, under trees, first seconds of GPS). */
export const MAX_ACCURACY_M = 35;
/**
 * Whether a new fix should be kept. Imprecise fixes and teleports are dropped, which is most of
 * what makes a phone's raw GPS track zig-zag and over-count distance.
 */
export function acceptPoint(prev: RunPoint | null, p: RunPoint, maxSpeedMs = SPORTS.run.maxSpeedMs): boolean {
  if (p.acc != null && p.acc > MAX_ACCURACY_M) return false;
  if (!prev) return true;
  if (p.t <= prev.t) return false;
  if (p.seg !== prev.seg) return true;
  const metres = haversine(prev, p);
  const seconds = (p.t - prev.t) / 1000;
  return metres / seconds <= maxSpeedMs;
}

/** Metres covered, within segments only. */
export function totalDistance(points: RunPoint[]): number {
  let d = 0;
  for (let i = 1; i < points.length; i++) if (points[i].seg === points[i - 1].seg) d += haversine(points[i - 1], points[i]);
  return d;
}

/** Seconds per kilometre (0 when there is no distance to speak of). */
export function paceSecPerKm(metres: number, ms: number): number {
  return metres < 10 ? 0 : ms / 1000 / (metres / 1000);
}

/** "5:32" for a pace, "–:––" while there isn't one yet. */
export function formatPace(secPerKm: number): string {
  if (!secPerKm || !Number.isFinite(secPerKm) || secPerKm > 59 * 60) return '–:––';
  const s = Math.round(secPerKm);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Kilometres an hour (0 when there is no distance to speak of). */
export function speedKmh(metres: number, ms: number): number {
  return metres < 10 || ms <= 0 ? 0 : metres / 1000 / (ms / 3_600_000);
}

/** "24.3", "–" while there isn't a speed yet. */
export const formatSpeed = (kmh: number) => (kmh > 0 && Number.isFinite(kmh) ? kmh.toFixed(1) : '–');

/** How fast, the way each sport counts it: pace for a run ("5:32" /km), speed for a ride ("24.3" km/h). */
export function rateOf(sport: ActivitySport, metres: number, ms: number): { value: string; unit: string } {
  return sport === 'ride' ? { value: formatSpeed(speedKmh(metres, ms)), unit: 'km/h' } : { value: formatPace(paceSecPerKm(metres, ms)), unit: '/km' };
}

/** A pace (seconds per km) shown as the sport counts it. */
export const rateFromPace = (sport: ActivitySport, secPerKm: number) =>
  sport === 'ride' ? { value: formatSpeed(secPerKm > 0 ? 3600 / secPerKm : 0), unit: 'km/h' } : { value: formatPace(secPerKm), unit: '/km' };

/**
 * Per-kilometre splits grouped into the sport's split length: a ride's twenty one-kilometre
 * splits become four of five. A last part-group is left out, like a last part-kilometre.
 */
export function groupSplits(splits: number[], everyKm: number): number[] {
  const out: number[] = [];
  for (let i = 0; i + everyKm <= splits.length; i += everyKm) out.push(splits.slice(i, i + everyKm).reduce((s, x) => s + x, 0));
  return out;
}

/** "5.02" kilometres. */
export const formatKm = (metres: number) => (metres / 1000).toFixed(2);

/** "1:02:03" or "27:41". */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/**
 * Running time at each whole kilometre, interpolated between the two fixes either side of it,
 * as the seconds each kilometre took. A last part-kilometre is left out: it isn't a split yet.
 */
export function kmSplits(points: RunPoint[]): number[] {
  const marks: number[] = [];
  let covered = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a.seg !== b.seg) continue;
    const step = haversine(a, b);
    // Half a metre of slack, so a kilometre run to the metre isn't lost to rounding.
    while (step > 0 && covered + step + 0.5 >= (marks.length + 1) * 1000) {
      const into = Math.min(step, (marks.length + 1) * 1000 - covered);
      marks.push(a.a + ((b.a - a.a) * into) / step);
    }
    covered += step;
  }
  return marks.map((ms, i) => Math.round((ms - (i === 0 ? 0 : marks[i - 1])) / 1000));
}

/** Pace over the last stretch of running, which is what "current pace" should feel like. */
export function recentPace(points: RunPoint[], windowMs = 30_000): number {
  const last = points[points.length - 1];
  if (!last) return 0;
  let metres = 0;
  let from = last;
  for (let i = points.length - 1; i > 0; i--) {
    const b = points[i];
    const a = points[i - 1];
    if (a.seg !== b.seg) break;
    metres += haversine(a, b);
    from = a;
    if (last.a - a.a >= windowMs) break;
  }
  return paceSecPerKm(metres, last.a - from.a);
}

/**
 * Metres climbed. GPS altitude wobbles by several metres even standing still, so it is smoothed
 * first and only rises past a small threshold count.
 */
export function ascent(points: RunPoint[], threshold = 2): number {
  const alts = points.map((p) => p.alt).filter((x): x is number => x != null && Number.isFinite(x));
  if (alts.length < 2) return 0;
  const smooth = alts.map((_, i) => {
    const w = alts.slice(Math.max(0, i - 2), i + 3);
    return w.reduce((s, x) => s + x, 0) / w.length;
  });
  let gain = 0;
  let base = smooth[0];
  for (const x of smooth) {
    if (x - base >= threshold) {
      gain += x - base;
      base = x;
    } else if (x < base) base = x;
  }
  return Math.round(gain);
}

/** Roughly a kilocalorie per kilogram per kilometre, the usual running estimate. */
export const runCalories = (metres: number, bodyKg: number | null) => (bodyKg && bodyKg > 0 ? Math.round((metres / 1000) * bodyKg) : null);

/**
 * Cycling burns by speed rather than distance: the Compendium of Physical Activities' METs for
 * riding at each pace, times body weight, times hours on the bike.
 */
export function rideCalories(metres: number, ms: number, bodyKg: number | null): number | null {
  if (!bodyKg || bodyKg <= 0 || ms <= 0) return null;
  const kmh = speedKmh(metres, ms);
  const met = kmh < 16 ? 4 : kmh < 19 ? 6.8 : kmh < 22 ? 8 : kmh < 25.5 ? 10 : 12;
  return Math.round(met * bodyKg * (ms / 3_600_000));
}

/** An estimate for a run or a ride; other cardio has no formula here (an import brings its own). */
export const caloriesFor = (sport: ActivitySport, metres: number, ms: number, bodyKg: number | null) =>
  sport === 'ride' ? rideCalories(metres, ms, bodyKg) : sport === 'run' ? runCalories(metres, bodyKg) : null;

export type RunSummary = {
  distanceM: number;
  activeMs: number;
  paceSecPerKm: number;
  splits: number[];
  ascentM: number;
};

export function summarise(points: RunPoint[], activeMs: number): RunSummary {
  const distanceM = totalDistance(points);
  return { distanceM, activeMs, paceSecPerKm: paceSecPerKm(distanceM, activeMs), splits: kmSplits(points), ascentM: ascent(points) };
}

/**
 * What is read out at each split: distance, time so far, and how that split went (its pace on a
 * run; its average speed on a ride, whose splits are five kilometres).
 */
export function splitAnnouncement(km: number, activeMs: number, splitSeconds: number, sport: Sport = 'run'): string {
  const total = Math.floor(activeMs / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const time = h > 0 ? `${h} hour${h === 1 ? '' : 's'} ${m} minute${m === 1 ? '' : 's'}` : `${m} minute${m === 1 ? '' : 's'} ${total % 60} seconds`;
  const head = `${km} kilometre${km === 1 ? '' : 's'}. Time, ${time}.`;
  if (sport === 'ride') {
    const kmh = splitSeconds > 0 ? (SPORTS.ride.splitKm * 3600) / splitSeconds : 0;
    return `${head} Last ${SPORTS.ride.splitKm} kilometres, ${kmh.toFixed(1)} kilometres an hour.`;
  }
  const pace = `${Math.floor(splitSeconds / 60)} ${String(splitSeconds % 60).padStart(2, '0')}`;
  return `${head} That kilometre, ${pace}.`;
}

/** The region a map should show to fit a route, with a margin. */
export function routeRegion(points: { lat: number; lon: number }[]) {
  if (points.length === 0) return null;
  const lats = points.map((p) => p.lat);
  const lons = points.map((p) => p.lon);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);
  return {
    latitude: (minLat + maxLat) / 2,
    longitude: (minLon + maxLon) / 2,
    latitudeDelta: Math.max(0.004, (maxLat - minLat) * 1.4),
    longitudeDelta: Math.max(0.004, (maxLon - minLon) * 1.4),
  };
}
