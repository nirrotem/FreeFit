import { linkOptions, linkTemplateExercises, unlinkTemplateExercise, type LinkTarget } from '../db/repo/templates';
import { describeSets } from '../domain/linkedHistory';
import { showMenu, type MenuOption } from './menu';

/**
 * Menu entries for linking an exercise with the same exercise in another template, so the two
 * progress as one ("Link with Push B…"), and for undoing it. Built from a template-exercise row:
 * an ad-hoc exercise on a day has none, and gets no entries.
 */
export function linkMenuOptions(templateExerciseId: number | null, exerciseName: string, linkedWith: string | null): MenuOption[] {
  if (templateExerciseId === null) return [];
  const found = linkOptions(templateExerciseId);
  if (!found) return [];
  const { self, candidates } = found;
  const options: MenuOption[] = [];
  if (candidates.length > 0) {
    options.push({
      label: candidates.length === 1 ? `Link with ${candidates[0].templateName}…` : 'Link with another workout…',
      onPress: () =>
        candidates.length === 1
          ? chooseNumbers(exerciseName, self, candidates[0])
          : showMenu(
              `Progress ${exerciseName} together with`,
              candidates.map((c) => ({ label: c.templateName, onPress: () => chooseNumbers(exerciseName, self, c) })),
            ),
    });
  }
  if (linkedWith) {
    options.push({ label: linkedWith.includes(',') ? 'Unlink from the others' : `Unlink from ${linkedWith}`, onPress: () => unlinkTemplateExercise(templateExerciseId) });
  }
  return options;
}

/** The line under a linked exercise's name on its card. */
export const linkNote = (linkedWith: string | null) => (linkedWith ? `Linked with ${linkedWith}` : null);

/**
 * Linked rows share one set of numbers, so linking asks which to carry on from. When both
 * already match there is nothing to choose.
 */
function chooseNumbers(exerciseName: string, self: LinkTarget, other: LinkTarget) {
  const mine = describeSets(self.sets);
  const theirs = describeSets(other.sets);
  if (mine === theirs) {
    linkTemplateExercises(self.id, other.id, 'mine');
    return;
  }
  showMenu(`${exerciseName} in ${self.templateName} and ${other.templateName} will share sets and progress together. Start from:`, [
    { label: `${self.templateName}: ${mine}`, onPress: () => linkTemplateExercises(self.id, other.id, 'mine') },
    { label: `${other.templateName}: ${theirs}`, onPress: () => linkTemplateExercises(self.id, other.id, 'theirs') },
  ]);
}
