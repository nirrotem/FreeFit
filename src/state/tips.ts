import { useSyncExternalStore } from 'react';
import type { View } from 'react-native';
import { getSetting, setSetting } from '../db/repo/settings';
import { parseSeen, serialiseSeen, type TipId } from '../domain/tips';

/**
 * Which first-run tips have been seen, and which controls they can point at right now. The
 * controls register themselves (see `TipTarget`) while their screen is in front; `TipHost`
 * measures them and draws the one tip that is due.
 */
const SEEN_KEY = 'tips_seen';
const OFF_KEY = 'tips_off';
/** Whether the person has been asked if they want the tips at all (see `chooseTips`). */
const ASKED_KEY = 'tips_asked';

type TipState = { seen: ReadonlySet<TipId>; off: boolean; asked: boolean };

// Read lazily: on a first launch the settings table doesn't exist until the database is migrated.
let state: TipState | null = null;
const listeners = new Set<() => void>();

function current(): TipState {
  if (!state) state = { seen: parseSeen(getSetting(SEEN_KEY)), off: getSetting(OFF_KEY) === 'yes', asked: getSetting(ASKED_KEY) === 'yes' };
  return state;
}

function update(next: TipState) {
  state = next;
  setSetting(SEEN_KEY, serialiseSeen(next.seen));
  setSetting(OFF_KEY, next.off ? 'yes' : 'no');
  setSetting(ASKED_KEY, next.asked ? 'yes' : 'no');
  listeners.forEach((l) => l());
}

/** Read the stored state afresh: after an import has written the settings underneath it. */
export function reloadTips() {
  state = null;
  listeners.forEach((l) => l());
}

/**
 * The answer to "want a quick tour?", asked once before the first tip (or on the welcome
 * screen). No turns them off for good, until "Show tips again".
 */
export function chooseTips(on: boolean) {
  update({ ...current(), off: !on, asked: true });
}

/** Mark a tip as seen: from its "Got it", or because the user just did what it points at. */
export function tipDone(id: TipId) {
  const s = current();
  if (s.seen.has(id)) return;
  update({ ...s, seen: new Set([...s.seen, id]) });
}

/** "Skip tips": none of them show again until they are asked for. */
export function skipTips() {
  update({ ...current(), off: true, asked: true });
}

/** "Show tips again", from the More menu: asked for, so no question first. */
export function resetTips() {
  update({ seen: new Set(), off: false, asked: true });
}

export function useTips(): TipState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    current,
  );
}

// --- the controls tips can point at --------------------------------------------------------

/**
 * Where a control lives. Most screens share the window; a modal sheet is laid out apart from it
 * (iOS slides it in natively, so a window measurement inside it comes out at the wrong height)
 * and draws its own tips, under a scope of its own (see `TipScope`).
 */
export const WINDOW_SCOPE = 'window';

/** Several screens can hold the same control (every tab has a timer); the newest one wins. */
const targets = new Map<string, Map<TipId, View[]>>();

export function registerTarget(id: TipId, view: View, scope = WINDOW_SCOPE) {
  const inScope = targets.get(scope) ?? new Map<TipId, View[]>();
  inScope.set(id, [...(inScope.get(id) ?? []), view]);
  targets.set(scope, inScope);
}

export function unregisterTarget(id: TipId, view: View, scope = WINDOW_SCOPE) {
  const inScope = targets.get(scope);
  if (!inScope) return;
  const left = (inScope.get(id) ?? []).filter((v) => v !== view);
  if (left.length > 0) inScope.set(id, left);
  else inScope.delete(id);
  if (inScope.size === 0) targets.delete(scope);
}

export function currentTargets(scope = WINDOW_SCOPE): [TipId, View][] {
  return [...(targets.get(scope)?.entries() ?? [])].map(([id, views]) => [id, views[views.length - 1]]);
}
