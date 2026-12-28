import { requireOptionalNativeModule, type NativeModule } from 'expo';
import { useSyncExternalStore } from 'react';
import { getGarminOn, setGarminOn } from '../db/repo/settings';
import { WATCH_STOP, watchTimer, type WatchSegment } from '../domain/watchTimer';

/**
 * The running timer on a Garmin watch. The FreeFit app on the watch (`watch/` in this repo) gets
 * each timer as it starts, through the Garmin Connect app on this phone, and counts it down and
 * buzzes by itself. The connection lives in `modules/garmin-watch` (Android only).
 */
export type GarminStatus = {
  state: 'off' | 'starting' | 'ready' | 'no-garmin-connect' | 'old-garmin-connect' | 'error';
  /** The watch's name in Garmin Connect. */
  watch: string | null;
  connected: boolean;
  /** What became of the last timer sent. */
  delivery: 'sending' | 'sent' | 'failed' | null;
  /** The FreeFit app on the watch has been heard from since this app started. */
  appSeen: boolean;
};

declare class GarminWatchModule extends NativeModule<{ onStatus: (status: GarminStatus) => void }> {
  start(appId: string): void;
  stop(): void;
  send(message: object): void;
}

/** The id in `watch/manifest.xml`. */
const WATCH_APP_ID = '44787515-9f7a-4b02-b4b1-b95b398b9273';

/** Null on iOS, in Expo Go, and in an APK from before the watch was supported. */
const native = requireOptionalNativeModule<GarminWatchModule>('GarminWatch');

/** Whether this build can talk to a Garmin at all. */
export const garminSupported = native !== null;

const OFF: GarminStatus = { state: 'off', watch: null, connected: false, delivery: null, appSeen: false };
let status: GarminStatus = OFF;
const listeners = new Set<() => void>();

native?.addListener('onStatus', (next) => {
  status = next;
  listeners.forEach((l) => l());
});

export function useGarminStatus(): GarminStatus {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => status,
  );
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
}

export function switchGarmin(on: boolean) {
  setGarminOn(on);
  if (on) startGarmin();
  else attempt(() => native?.stop());
}

/** The watch has been told of a timer that a stop would have to take back. */
let showing = false;

export function showOnWatch(segments: WatchSegment[], opts: { startedAt: number; name?: string | null; done?: string }) {
  if (!native || !getGarminOn()) return;
  showing = true;
  attempt(() => native.send(watchTimer(segments, opts)));
}

export function clearWatch() {
  if (!native || !showing) return;
  showing = false;
  attempt(() => native.send(WATCH_STOP));
}
