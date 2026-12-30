import { db } from '..';
import { notify } from '../live';

export function getSetting(key: string): string | null {
  return db.getFirstSync<{ value: string }>('SELECT value FROM settings WHERE key = ?', key)?.value ?? null;
}

export function setSetting(key: string, value: string) {
  db.runSync('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
  notify();
}

export const REST_SECONDS_KEY = 'rest_seconds';
export const DEFAULT_REST_SECONDS = 180;

export function getRestSeconds(): number {
  const n = Number(getSetting(REST_SECONDS_KEY));
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_REST_SECONDS;
}

export function setRestSeconds(seconds: number) {
  setSetting(REST_SECONDS_KEY, String(Math.max(5, Math.round(seconds))));
}

/** Rest after a full superset round: shorter than the plain rest because the pair already alternates. */
export const SUPERSET_REST_SECONDS_KEY = 'superset_rest_seconds';
export const DEFAULT_SUPERSET_REST_SECONDS = 120;

export function getSupersetRestSeconds(): number {
  const n = Number(getSetting(SUPERSET_REST_SECONDS_KEY));
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_SUPERSET_REST_SECONDS;
}

export function setSupersetRestSeconds(seconds: number) {
  setSetting(SUPERSET_REST_SECONDS_KEY, String(Math.max(5, Math.round(seconds))));
}

/** Rest after the last set of an exercise (or superset): you're walking to the next one, so it's shorter. */
export const FINAL_SET_REST_SECONDS_KEY = 'final_set_rest_seconds';
export const DEFAULT_FINAL_SET_REST_SECONDS = 120;

export function getFinalSetRestSeconds(): number {
  const n = Number(getSetting(FINAL_SET_REST_SECONDS_KEY));
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_FINAL_SET_REST_SECONDS;
}

export function setFinalSetRestSeconds(seconds: number) {
  setSetting(FINAL_SET_REST_SECONDS_KEY, String(Math.max(5, Math.round(seconds))));
}

/** Whether that rest runs at all. Kept apart from its length, which is still there when it is switched back on. */
export const FINAL_SET_REST_KEY = 'final_set_rest';

export function getFinalSetRestOn(): boolean {
  return getSetting(FINAL_SET_REST_KEY) !== 'off';
}

export function setFinalSetRestOn(on: boolean) {
  setSetting(FINAL_SET_REST_KEY, on ? 'on' : 'off');
}

/** Spoken announcements in the hands-free modes. */
export const VOICE_KEY = 'voice_announcements';

export function getVoiceOn(): boolean {
  return getSetting(VOICE_KEY) !== 'off';
}

export function setVoiceOn(on: boolean) {
  setSetting(VOICE_KEY, on ? 'on' : 'off');
}

export const TIMER_TONE_KEY = 'timer_tone';

export function getTimerTone(): string | null {
  return getSetting(TIMER_TONE_KEY);
}

export function setTimerTone(id: string) {
  setSetting(TIMER_TONE_KEY, id);
}

/** The timer on a Garmin watch. On unless switched off: without a watch it does nothing. */
export const GARMIN_KEY = 'garmin_watch';

export function getGarminOn(): boolean {
  return getSetting(GARMIN_KEY) !== 'off';
}

export function setGarminOn(on: boolean) {
  setSetting(GARMIN_KEY, on ? 'on' : 'off');
}

/** The last thing done on the watch that this phone has counted in (see `watch/sync`). */
export const GARMIN_ACK_KEY = 'garmin_ack';

export function getGarminAck(): number {
  return Number(getSetting(GARMIN_ACK_KEY)) || 0;
}

export function setGarminAck(id: number) {
  setSetting(GARMIN_ACK_KEY, String(id));
}

/**
 * Whether the welcome screen and setup have been through once. Kept as a setting rather than a
 * "do they have any templates?" check so that deleting every template later doesn't drop the
 * user back into onboarding.
 */
export const ONBOARDED_KEY = 'onboarded';

export function isOnboarded(): boolean {
  return getSetting(ONBOARDED_KEY) === 'yes';
}

export function setOnboarded(done: boolean) {
  setSetting(ONBOARDED_KEY, done ? 'yes' : 'no');
}
