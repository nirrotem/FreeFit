import { getRestSeconds } from '../db/repo/settings';
import { getTemplateExerciseRest, setTemplateExerciseRest } from '../db/repo/templates';
import { formatDuration } from '../domain/dates';
import { showMenu, type MenuOption } from './menu';

const PRESETS = [45, 60, 75, 90, 120, 150, 180, 210, 240, 300];

/** "1:30" or "default (3:00)", for the exercise's ⋯ menu. */
export function restLabel(restSeconds: number | null): string {
  return restSeconds === null ? `default (${formatDuration(getRestSeconds())})` : formatDuration(restSeconds);
}

/** The line under an exercise's name when it has a rest of its own; nothing when it uses the default. */
export function restNote(restSeconds: number | null): string | null {
  return restSeconds === null ? null : `Rest ${formatDuration(restSeconds)}`;
}

/**
 * The exercise's ⋯ menu entry for its rest between sets in this template. The rest belongs to the
 * template row, so the same exercise in another workout keeps its own; an ad-hoc exercise on a
 * day (no template row) has none to set and gets no entry, like its progression rule.
 */
export function restMenuOptions(ex: { templateExerciseId: number | null; exerciseName: string }): MenuOption[] {
  const id = ex.templateExerciseId;
  if (id === null) return [];
  // Read fresh: the cards may have been drawn before the last change.
  const current = getTemplateExerciseRest(id);
  return [
    {
      label: `Rest time: ${restLabel(current)}…`,
      onPress: () => {
        const mark = (on: boolean) => (on ? '  ✓' : '');
        // A length set with the template editor's ± that isn't a preset still shows as chosen.
        const odd = current !== null && !PRESETS.includes(current) ? [{ label: `${formatDuration(current)}  ✓`, onPress: () => {} }] : [];
        showMenu(`${ex.exerciseName}: rest between sets in this workout`, [
          { label: `Timer default (${formatDuration(getRestSeconds())})${mark(current === null)}`, onPress: () => setTemplateExerciseRest(id, null) },
          ...odd,
          ...PRESETS.map((s) => ({ label: `${formatDuration(s)}${mark(current === s)}`, onPress: () => setTemplateExerciseRest(id, s) })),
        ]);
      },
    },
  ];
}

/** Several notes under an exercise's name on one line ("Linked with Push B · Rest 2:00"). */
export function joinNotes(...notes: (string | null | undefined)[]): string | null {
  return notes.filter(Boolean).join(' · ') || null;
}
