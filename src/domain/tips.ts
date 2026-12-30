/**
 * First-run tips: a bouncing arrow and a line of text pointing at a real control, one at a time,
 * until the user has seen each one. Pure, unit-tested; the overlay that draws them is
 * `components/TipHost.tsx` and the controls register themselves with `TipTarget`.
 *
 * Only tips whose control is on the screen in front of the user can show, so the order below is
 * a priority, not a script: on the day screen the tick comes first, in the calendar its picker.
 */

export const TIPS = [
  { id: 'tick', text: "Tick a set when you finish it. The first tick starts today's workout." },
  { id: 'setPlay', text: 'Timed exercise: tap play to start the clock. The set ticks itself when time is up.' },
  { id: 'setEdit', text: 'Tap a set to change its weight and reps.' },
  { id: 'timer', text: 'Rest timer. It starts by itself when you tick a set. Tap to start or stop it, hold it to change the times.' },
  { id: 'plans', text: 'Your plans live here: templates, routines and schedules.' },
  { id: 'social', text: 'Friends: add people by username and see each other\'s week. No login.' },
  { id: 'calendar', text: 'Tap for the calendar and your progress charts.' },
  { id: 'days', text: 'Step through the days: back to see what you did, forward to plan ahead.' },
  { id: 'cardMenu', text: 'More for this exercise: add a set, pair it as a superset, or see its progress chart.' },
  { id: 'hold', text: 'Hold an exercise to drag it into a new place.' },
  { id: 'stretchAuto', text: 'Auto mode runs the whole routine for you, out loud and hands-free.' },
  { id: 'stretchPlay', text: 'Or tap a stretch to time just that one. It ticks itself at the end.' },
  { id: 'runStart', text: 'Record a run or a ride: distance, pace or speed, splits and your route on a map. It keeps going with the phone locked.' },
  { id: 'hiitPlay', text: 'Tap a block to run it: work, rest and repeat, with a beep at every switch.' },
  { id: 'itemHold', text: 'Hold one to move it. Hold and let go for its options.' },
  { id: 'schedule', text: 'Switch to another schedule, or have a new one built for you.' },
  { id: 'planMenu', text: 'Use this one today, edit it or delete it. Hold a row to change the order they cycle in.' },
  { id: 'more', text: 'Backups, building a plan, and showing these tips again.' },
  { id: 'editorSet', text: 'Tap a set to change its target.' },
  { id: 'calendarKinds', text: 'Choose what the calendar shows: workouts, stretching, yoga, cardio.' },
  { id: 'charts', text: 'Progress charts for every exercise.' },
] as const;

export type TipId = (typeof TIPS)[number]['id'];

export const TIP_ORDER: TipId[] = TIPS.map((t) => t.id);

export const tipText = (id: TipId): string => TIPS.find((t) => t.id === id)!.text;

/** The tip to show: the first in priority order that hasn't been seen and is on screen. */
export function nextTip(seen: ReadonlySet<string>, onScreen: ReadonlySet<string>, order: readonly TipId[] = TIP_ORDER): TipId | null {
  for (const id of order) if (!seen.has(id) && onScreen.has(id)) return id;
  return null;
}

/** Stored as a comma list in settings; unknown ids (from an older version) are dropped. */
export function parseSeen(stored: string | null | undefined): Set<TipId> {
  const known = new Set<string>(TIP_ORDER);
  return new Set((stored ?? '').split(',').filter((id): id is TipId => known.has(id)));
}

export const serialiseSeen = (seen: ReadonlySet<string>): string => TIP_ORDER.filter((id) => seen.has(id)).join(',');

export type Rect = { x: number; y: number; width: number; height: number };

/** Where the arrow and bubble go: under the control when it sits high, above it when low. */
export function placeTip(target: Rect, screen: { width: number; height: number }, bubbleWidth: number, margin = 16) {
  const centre = target.x + target.width / 2;
  const below = target.y + target.height / 2 < screen.height * 0.55;
  const width = Math.min(bubbleWidth, screen.width - margin * 2);
  const left = Math.min(Math.max(centre - width / 2, margin), screen.width - margin - width);
  return {
    below,
    arrowLeft: Math.min(Math.max(centre - 16, margin), screen.width - margin - 32),
    // Arrow sits in the gap between the control and the bubble; the bubble hangs off the arrow.
    arrowTop: below ? target.y + target.height + 4 : target.y - 38,
    bubbleLeft: left,
    bubbleWidth: width,
    bubbleTop: below ? target.y + target.height + 40 : undefined,
    bubbleBottom: below ? undefined : screen.height - target.y + 40,
  };
}

/**
 * A control counts as on screen when it is inside the area tips are drawn over, clear of what
 * covers its edges: for the whole window, the status bar above and the tab bar below.
 */
export function isOnScreen(target: Rect, screen: { width: number; height: number }, edges = { top: 44, bottom: 84 }): boolean {
  return (
    target.width > 0 &&
    target.height > 0 &&
    target.y >= edges.top &&
    target.y + target.height <= screen.height - edges.bottom &&
    target.x < screen.width &&
    target.x + target.width > 0
  );
}
