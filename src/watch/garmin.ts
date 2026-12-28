import { requireOptionalNativeModule, type NativeModule } from 'expo';
import { useSyncExternalStore } from 'react';
import { getGarminOn, setGarminOn } from '../db/repo/settings';
import { watchStop, watchTimer, type TimerInfo, type WatchPlan, type WatchSegment } from '../domain/watchMessages';

/**
 * The line to the FreeFit app on a Garmin watch (`watch/` in this repo), through the Garmin Connect
 * app on this phone. The watch gets each timer as it starts, and counts it down and buzzes by
 * itself; it also gets the day's workout, and tells which sets were ticked on it (`watch/sync`).
 * The connection lives in `modules/garmin-watch` (Android only).
 */
export type GarminStatus = {
  state: 'off' | 'starting' | 'ready' | 'no-garmin-connect' | 'old-garmin-connect' | 'error';
  /** The watch's name in Garmin Connect. */
  watch: string | null;
  connected: boolean;
  /** What became of the last message sent. */
  delivery: 'sending' | 'sent' | 'failed' | null;
  /**
   * The message format of the FreeFit app on the watch, 0 until it has been heard from since this
   * app started. 1 only knows the timer (`WATCH_PLAN_PROTOCOL`).
   */
  appVersion: number;
};

declare class GarminWatchModule extends NativeModule<{
  onStatus: (status: GarminStatus) => void;
  /** The watch said something, as JSON. */
  onMessage: (event: { json: string }) => void;
}> {
  start(appId: string): void;
  stop(): void;
  /** Each kind waits for its turn in its own place, where a newer one replaces it. */
  send(kind: 'timer' | 'plan', message: object): void;
  /** Have the watch say hello again, with whatever this phone hasn't counted in yet. */
  ask(): void;
}

/** The id in `watch/manifest.xml`. */
const WATCH_APP_ID = '44787515-9f7a-4b02-b4b1-b95b398b9273';

/** Null on iOS, in Expo Go, and in an APK from before the watch was supported. */
const native = requireOptionalNativeModule<GarminWatchModule>('GarminWatch');

/** Whether this build can talk to a Garmin at all. */
export const garminSupported = native !== null;

const OFF: GarminStatus = { state: 'off', watch: null, connected: false, delivery: null, appVersion: 0 };
let status: GarminStatus = OFF;
const listeners = new Set<() => void>();

native?.addListener('onStatus', (next) => {
  status = next;
  listeners.forEach((l) => l());
});

export const garminStatus = () => status;

export function onGarminStatus(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useGarminStatus(): GarminStatus {
  return useSyncExternalStore(onGarminStatus, garminStatus);
}

/** Hear what the watch says; `message` is as it came. */
export function onWatchMessage(listener: (message: unknown) => void) {
  native?.addListener('onMessage', ({ json }) => attempt(() => listener(JSON.parse(json))));
}

/** The watch is an extra: whatever goes wrong with it must not touch the timer on the phone. */
function attempt(action: () => void) {
  try {
    action();
  } catch {}
}

/** On launch, so the link is up by the time the first set is ticked. */
export function startGarmin() {
  if (native && getGarminOn()) attempt(() => native.start(WATCH_APP_ID));
  // The app on the watch may have been open for a while.
  askWatch();
}

export function switchGarmin(on: boolean) {
  setGarminOn(on);
  if (on) startGarmin();
  else attempt(() => native?.stop());
}

/** The watch has been told of a timer that a stop would have to take back. */
let showing = false;

export function showOnWatch(segments: WatchSegment[], info: TimerInfo) {
  if (!native || !getGarminOn()) return;
  showing = true;
  attempt(() => native.send('timer', watchTimer(segments, info)));
}

export function clearWatch() {
  if (!native || !showing) return;
  showing = false;
  attempt(() => native.send('timer', watchStop(Date.now())));
}

export function sendPlan(plan: WatchPlan) {
  if (native && getGarminOn()) attempt(() => native.send('plan', plan));
}

export function askWatch() {
  if (native && getGarminOn()) attempt(() => native.ask());
}
