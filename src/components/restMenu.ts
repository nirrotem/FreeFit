import { getExerciseRest, setExerciseRest } from '../db/repo/exercises';
import { getRestSeconds } from '../db/repo/settings';
import { formatDuration } from '../domain/dates';
import { showMenu, type MenuOption } from './menu';

const PRESETS = [60, 90, 120, 150, 180, 240, 300];

type Subject = { exerciseId: number; exerciseName: string };

/** "Rest: 1:30" or "Rest: default (3:00)", for the exercise's ⋯ menu and the form. */
export function restLabel(restSeconds: number | null): string {
  return restSeconds === null ? `default (${formatDuration(getRestSeconds())})` : formatDuration(restSeconds);
}

/** The line under an exercise's name when it has a rest of its own; nothing when it uses the default. */
export function restNote(restSeconds: number | null): string | null {
  return restSeconds === null ? null : `Rest ${formatDuration(restSeconds)}`;
}

/**
 * The exercise's ⋯ menu entry for its own rest between sets. It opens a short list of lengths;
 * `onCustom` (the exercise's form, with a stepper) covers anything else. The rest belongs to the
 * exercise itself, so it applies in every template and on every day it appears.
 */
export function restMenuOption(ex: Subject, onCustom: () => void): MenuOption {
  // Read fresh: the cards may have been drawn before the last change.
  const current = getExerciseRest(ex.exerciseId);
  return {
    label: `Rest time: ${restLabel(current)}…`,
    onPress: () => {
      const mark = (on: boolean) => (on ? '  ✓' : '');
      showMenu(`${ex.exerciseName}: rest between sets`, [
        { label: `Timer default (${formatDuration(getRestSeconds())})${mark(current === null)}`, onPress: () => setExerciseRest(ex.exerciseId, null) },
        ...PRESETS.map((s) => ({ label: `${formatDuration(s)}${mark(current === s)}`, onPress: () => setExerciseRest(ex.exerciseId, s) })),
        {
          label: current !== null && !PRESETS.includes(current) ? `Other: ${formatDuration(current)}  ✓` : 'Other…',
          onPress: onCustom,
        },
      ]);
    },
  };
}

/** Several notes under an exercise's name on one line ("Linked with Push B · Rest 2:00"). */
export function joinNotes(...notes: (string | null | undefined)[]): string | null {
  return notes.filter(Boolean).join(' · ') || null;
}
