import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { notify } from '../db/live';
import { getSetting, setSetting } from '../db/repo/settings';
import { deleteImportedRuns, knownImports, upsertImportedRun } from '../db/repo/runs';
import { db } from '../db';
import { addDays, toDateKey, todayKey } from '../domain/dates';
import {
  API_BASE,
  authHeader,
  hrSeries,
  importFrom,
  isUnavailable,
  movingClock,
  normaliseAthleteId,
  parseStreams,
  routeFromStreams,
  splitsFromStreams,
  summaryFromActivity,
  syncOldest,
  yearWindows,
  type IcuActivity,
  type ImportedSummary,
} from '../domain/intervals';

/**
 * Cardio from intervals.icu, pulled onto the phone. The person pastes their personal API key once
 * (it goes in the keychain and is only ever sent to intervals.icu); after that the app syncs by
 * itself when it is opened or comes back, and from the "Sync now" button.
 */

const KEY_STORE = 'freefit_intervals_key';
const ATHLETE = 'intervals_athlete';
const ATHLETE_NAME = 'intervals_athlete_name';
const FROM = 'intervals_from';
const FROM_DAYS = 'intervals_from_days';
const OTHER = 'intervals_other_cardio';
const SYNCED_AT = 'intervals_synced_at';
const LAST = 'intervals_last_result';

/** How far back the import reaches, in days; 0 is everything intervals.icu has. */
export const FROM_CHOICES = [
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
  { days: 365, label: '1 year' },
  { days: 0, label: 'All' },
] as const;
export const DEFAULT_FROM_DAYS = 0;

/** A long import keeps the screen on, so the phone doesn't sleep and pause it half-way. */
const KEEP_AWAKE_TAG = 'intervals-import';

/** Don't sync on its own more often than this. */
const AUTO_EVERY_MS = 15 * 60_000;

export type SyncResult = {
  at: number;
  added: number;
  updated: number;
  /** Stubs intervals.icu isn't allowed to pass on (synced to it from Strava). */
  unavailable: number;
  error?: string;
};

export type Connection = {
  athleteId: string;
  athleteName: string | null;
  fromDays: number;
  otherCardio: boolean;
  syncedAt: number | null;
  last: SyncResult | null;
};

/** The connection as stored (safe during render: no keychain read). Null when not connected. */
export function readConnection(): Connection | null {
  const athleteId = getSetting(ATHLETE);
  if (!athleteId) return null;
  let last: SyncResult | null = null;
  try {
    last = JSON.parse(getSetting(LAST) ?? 'null');
  } catch {
    last = null;
  }
  const rawDays = getSetting(FROM_DAYS);
  const days = rawDays === null ? NaN : Number(rawDays);
  const synced = Number(getSetting(SYNCED_AT));
  return {
    athleteId,
    athleteName: getSetting(ATHLETE_NAME) || null,
    fromDays: Number.isFinite(days) && days >= 0 ? days : DEFAULT_FROM_DAYS,
    otherCardio: getSetting(OTHER) !== 'off',
    syncedAt: Number.isFinite(synced) && synced > 0 ? synced : null,
    last,
  };
}

// --- whether a sync is running, and how far it has got, for the screens -------------------------

/** New activities brought in so far, of how many this sync found (null until it knows). */
export type SyncProgress = { done: number; total: number };

let syncing = false;
let progress: SyncProgress | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const setSyncing = (on: boolean) => {
  syncing = on;
  progress = null;
  emit();
};
const setProgress = (done: number, total: number) => {
  progress = { done, total };
  emit();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

export function useIntervalsSyncing(): boolean {
  return useSyncExternalStore(subscribe, () => syncing);
}

export function useIntervalsProgress(): SyncProgress | null {
  return useSyncExternalStore(subscribe, () => progress);
}

// --- the API --------------------------------------------------------------------------------------

export class IntervalsError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

async function get<T>(path: string, apiKey: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(API_BASE + path, { headers: { authorization: authHeader(apiKey), accept: 'application/json' } });
  } catch {
    throw new IntervalsError("Can't reach intervals.icu right now. Check your connection.", 0);
  }
  if (res.status === 401 || res.status === 403) throw new IntervalsError("intervals.icu didn't accept that API key (or athlete ID).", res.status);
  if (res.status === 404) throw new IntervalsError("intervals.icu doesn't know that athlete ID.", res.status);
  if (res.status === 429) throw new IntervalsError('intervals.icu asked us to slow down. Try again in a few minutes.', res.status);
  if (!res.ok) throw new IntervalsError(`intervals.icu answered with an error (${res.status}).`, res.status);
  try {
    return (await res.json()) as T;
  } catch {
    throw new IntervalsError('intervals.icu sent something unexpected.', res.status);
  }
}

/**
 * Check the key against intervals.icu and save the connection; the first sync follows. A blank
 * athlete ID means "whoever owns this key" (intervals.icu's athlete 0), and the real one is
 * taken from the answer.
 */
export async function connect(athleteText: string, apiKey: string, fromDays: number, otherCardio: boolean): Promise<void> {
  const key = apiKey.trim();
  if (!key) throw new IntervalsError('Paste your API key first.', 0);
  const asked = normaliseAthleteId(athleteText);
  const athlete = await get<{ id?: string | number; name?: string | null }>(`/athlete/${encodeURIComponent(asked)}`, key);
  const id = athlete?.id != null && String(athlete.id) !== '0' ? String(athlete.id) : asked;
  await SecureStore.setItemAsync(KEY_STORE, key);
  setSetting(ATHLETE_NAME, athlete?.name?.trim() || '');
  setSetting(FROM_DAYS, String(fromDays));
  setSetting(FROM, importFrom(fromDays, todayKey()));
  setSetting(OTHER, otherCardio ? 'on' : 'off');
  db.runSync('DELETE FROM settings WHERE key IN (?, ?)', SYNCED_AT, LAST);
  // Last, because it is what makes the app consider itself connected.
  setSetting(ATHLETE, id);
}

/** Forget the key and the connection; optionally take everything imported with it. */
export async function disconnect(removeImported: boolean) {
  await SecureStore.deleteItemAsync(KEY_STORE).catch(() => {});
  db.runSync('DELETE FROM settings WHERE key IN (?, ?, ?, ?, ?, ?, ?)', ATHLETE, ATHLETE_NAME, FROM, FROM_DAYS, OTHER, SYNCED_AT, LAST);
  if (removeImported) deleteImportedRuns();
  notify();
}

/** Reach further back (or less far, or everything): the next sync starts again from there. */
export function setFromDays(days: number) {
  setSetting(FROM_DAYS, String(days));
  setSetting(FROM, importFrom(days, todayKey()));
  db.runSync('DELETE FROM settings WHERE key = ?', SYNCED_AT);
  notify();
}

/** Whether walks, the elliptical, rowing and so on come in too, or only runs and rides. */
export function setOtherCardio(on: boolean) {
  setSetting(OTHER, on ? 'on' : 'off');
  // Off → on has to look back again for the ones it passed over.
  if (on) db.runSync('DELETE FROM settings WHERE key = ?', SYNCED_AT);
  notify();
}

/**
 * Fetch what's new (and what changed) since the last sync. The first sync reaches back as far as
 * was chosen, all of it if "All", a year at a time; after that each one looks back a week. New
 * activities bring their streams for the route, splits and heart-rate chart, newest first, and
 * show up as they arrive. One whose streams fail still comes in with its summary.
 *
 * A long import that is cut short (the app closed, the network gone, intervals.icu asking us to
 * slow down) loses nothing: what came in stays, the sync isn't marked done, and the next one
 * lists the same range again and fetches only what is still missing.
 *
 * Throws an IntervalsError when it couldn't finish; the outcome is stored for the settings
 * screen either way.
 */
export async function syncNow(): Promise<SyncResult> {
  const conn = readConnection();
  if (!conn) throw new IntervalsError('intervals.icu is not connected.', 0);
  if (syncing) return conn.last ?? { at: Date.now(), added: 0, updated: 0, unavailable: 0 };
  setSyncing(true);
  const result: SyncResult = { at: Date.now(), added: 0, updated: 0, unavailable: 0 };
  let awake = false;
  try {
    const key = await SecureStore.getItemAsync(KEY_STORE);
    if (!key) throw new IntervalsError('The API key is missing from this phone. Connect again.', 401);
    const from = getSetting(FROM) ?? importFrom(conn.fromDays, todayKey());
    const oldest = syncOldest(from, conn.syncedAt ? toDateKey(new Date(conn.syncedAt)) : null);
    const newest = addDays(todayKey(), 1);
    const athlete = encodeURIComponent(conn.athleteId);
    const { have, skipped } = knownImports();

    // First the lists, a year at a time: activities already here just get their summary
    // refreshed, new ones are queued for their streams.
    const fresh: ImportedSummary[] = [];
    const queued = new Set<string>();
    for (const [o, n] of yearWindows(oldest, newest)) {
      const list = await get<IcuActivity[]>(`/athlete/${athlete}/activities?oldest=${o}&newest=${n}`, key);
      for (const a of Array.isArray(list) ? list : []) {
        const id = String(a?.id ?? '');
        if (!id || skipped.has(id) || queued.has(id)) continue;
        if (isUnavailable(a)) {
          result.unavailable++;
          continue;
        }
        const summary = summaryFromActivity(a);
        if (!summary || (summary.sport === 'cardio' && !conn.otherCardio)) continue;
        if (have.has(id)) {
          upsertImportedRun(summary);
          result.updated++;
          continue;
        }
        queued.add(id);
        fresh.push(summary);
      }
    }

    // Then each new one with its streams, newest first, showing them as they come.
    if (fresh.length > 20) {
      awake = true;
      activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {});
    }
    fresh.sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1));
    setProgress(0, fresh.length);
    for (const summary of fresh) {
      let extra: Parameters<typeof upsertImportedRun>[1];
      try {
        const raw = await get<unknown>(`/activity/${encodeURIComponent(summary.externalId)}/streams.json?types=time,distance,latlng,heartrate,altitude`, key);
        const streams = parseStreams(raw);
        const clock = movingClock(streams.time, streams.distance);
        extra = {
          route: summary.sport === 'yoga' ? [] : routeFromStreams(streams, clock, Date.parse(summary.startedAt)),
          splits: summary.sport === 'cardio' || summary.sport === 'yoga' ? [] : splitsFromStreams(clock, streams.distance),
          hrSeries: hrSeries(streams.time, streams.heartrate),
        };
      } catch (e) {
        // A bad key or "slow down" stops the import (the next sync carries on from here); any
        // other failure costs this one its map and charts, not its place in the history.
        if (e instanceof IntervalsError && (e.status === 401 || e.status === 403 || e.status === 429)) throw e;
      }
      upsertImportedRun(summary, extra);
      result.added++;
      setProgress(result.added, fresh.length);
      if (result.added % 10 === 0) notify();
    }
    setSetting(SYNCED_AT, String(result.at));
    return result;
  } catch (e) {
    result.error = e instanceof Error ? e.message : String(e);
    if (result.added > 0) result.error += ` ${result.added} came in before it stopped; the next sync carries on.`;
    throw e;
  } finally {
    if (awake) deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {});
    setSetting(LAST, JSON.stringify(result));
    notify();
    setSyncing(false);
  }
}

/** A sync in the background when the app opens or comes back, if the last one was a while ago. */
export function syncIfDue() {
  const conn = readConnection();
  if (!conn || syncing) return;
  if (conn.syncedAt && Date.now() - conn.syncedAt < AUTO_EVERY_MS) return;
  // A failed automatic sync waits as long as a successful one before trying again.
  if (conn.last?.error && Date.now() - conn.last.at < AUTO_EVERY_MS) return;
  syncNow().catch(() => {});
}

let started = false;

/** Called once at launch. */
export function startIntervalsSync() {
  if (started) return;
  started = true;
  // Give the first screen a moment before going to the network.
  setTimeout(syncIfDue, 3000);
  AppState.addEventListener('change', (s) => {
    if (s === 'active') syncIfDue();
  });
}
