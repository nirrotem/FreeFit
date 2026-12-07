import { db } from '..';
import { notify } from '../live';
import type {
  CatalogueExercise,
  CatalogueHiit,
  CatalogueStretch,
  PlanHiitRoutine,
  PlanRoutine,
  PlanTemplate,
} from '../../domain/planner';
import { DEFAULT_VARIETY, rotatable } from '../../domain/planner';
import { addHiitTemplateItem, createHiitTemplate } from './hiit';
import { createSchedule, uniqueScheduleName } from './schedules';
import { addStretchTemplateItem, createStretchTemplate, updateStretchTemplateItem } from './stretches';
import { createTemplate, insertTemplateExercise, writeProgressionRule, writeRepRange } from './templates';

/**
 * The bridge between the pure planner and the database: it hands the planner the catalogues it
 * may choose from, then writes whatever it produced back as ordinary templates and routines:
 * indistinguishable, afterwards, from ones made by hand.
 */

export function exerciseCatalogue(): CatalogueExercise[] {
  return db.getAllSync<CatalogueExercise>('SELECT name, category, measure FROM exercises ORDER BY category, name');
}

export function stretchCatalogue(): CatalogueStretch[] {
  return db
    .getAllSync<{ name: string; area: string; two_sided: number; default_seconds: number; default_reps: number }>(
      'SELECT name, area, two_sided, default_seconds, default_reps FROM stretches ORDER BY area, name',
    )
    .map((r) => ({
      name: r.name,
      area: r.area,
      twoSided: r.two_sided === 1,
      defaultSeconds: r.default_seconds,
      defaultReps: r.default_reps,
    }));
}

export function hiitCatalogue(): CatalogueHiit[] {
  return db
    .getAllSync<{ name: string; category: string; kind: 'interval' | 'steady'; work_seconds: number; rest_seconds: number; rounds: number }>(
      'SELECT name, category, kind, work_seconds, rest_seconds, rounds FROM hiit_exercises ORDER BY category, name',
    )
    .map((r) => ({
      name: r.name,
      category: r.category,
      kind: r.kind,
      workSeconds: r.work_seconds,
      restSeconds: r.rest_seconds,
      rounds: r.rounds,
    }));
}

const idByName = (table: string, name: string) =>
  db.getFirstSync<{ id: number }>(`SELECT id FROM ${table} WHERE name = ? COLLATE NOCASE`, name)?.id ?? null;

/**
 * Write generated workout templates into a brand new schedule, which becomes the active one.
 * The block you were on is left exactly as it was, so a plan you don't get on with is one tap
 * away from being swapped back.
 */
export function applyWorkoutPlan(plan: PlanTemplate[], scheduleName = 'My plan'): string[] {
  const made: string[] = [];
  db.withTransactionSync(() => {
    const scheduleId = createSchedule('workout', uniqueScheduleName('workout', scheduleName), true);
    for (const template of plan) {
      if (template.exercises.length === 0) continue;
      const templateId = createTemplate(template.name, scheduleId);
      for (const ex of template.exercises) {
        const exerciseId = idByName('exercises', ex.name);
        if (exerciseId === null) continue;
        const sets = Array.from({ length: ex.sets }, () => ({ weight: ex.weightKg, reps: ex.reps }));
        const { id } = insertTemplateExercise(templateId, exerciseId, sets);
        // A hold is timed and has no progression; anything counted starts from the generated rule.
        if (ex.timed) continue;
        // Already inside this transaction: the write-only forms, since SQLite can't nest one.
        writeProgressionRule(id, { increment: ex.increment, everyRuns: 1 });
        writeRepRange(id, ex.repMin, ex.repMax);
      }
      // Generated plans keep their accessories fresh by default: each one swaps for a close
      // variation every few sessions; the main lifts and holds stay put (see planner.ts, "variety").
      const placed = db.getAllSync<{ id: number; name: string; category: string; measure: 'reps' | 'time' }>(
        `SELECT te.id, e.name, e.category, e.measure FROM template_exercises te JOIN exercises e ON e.id = te.exercise_id
          WHERE te.template_id = ? ORDER BY te.position`,
        templateId,
      );
      for (const r of rotatable(placed)) db.runSync('UPDATE template_exercises SET variety_every = ? WHERE id = ?', DEFAULT_VARIETY, r.id);
      made.push(template.name);
    }
  });
  notify();
  return made;
}

export function applyStretchPlan(plan: PlanRoutine[], scheduleName = 'Stretching'): string[] {
  const made: string[] = [];
  db.withTransactionSync(() => {
    const scheduleId = createSchedule('stretch', uniqueScheduleName('stretch', scheduleName), true);
    for (const routine of plan) {
      if (routine.items.length === 0) continue;
      const templateId = createStretchTemplate(routine.name, scheduleId);
      for (const item of routine.items) {
        const stretchId = idByName('stretches', item.name);
        if (stretchId === null) continue;
        const itemId = addStretchTemplateItem(templateId, stretchId);
        updateStretchTemplateItem(itemId, item.seconds);
      }
      made.push(routine.name);
    }
  });
  notify();
  return made;
}

export function applyHiitPlan(plan: PlanHiitRoutine[], scheduleName = 'Conditioning'): string[] {
  const made: string[] = [];
  db.withTransactionSync(() => {
    const scheduleId = createSchedule('hiit', uniqueScheduleName('hiit', scheduleName), true);
    for (const routine of plan) {
      if (routine.blocks.length === 0) continue;
      const templateId = createHiitTemplate(routine.name, scheduleId);
      for (const b of routine.blocks) {
        addHiitTemplateItem(templateId, { name: b.name, kind: b.kind, workSeconds: b.workSeconds, restSeconds: b.restSeconds, rounds: b.rounds });
      }
      made.push(routine.name);
    }
  });
  notify();
  return made;
}

/** True when the user has at least one plan of any kind: used to decide if setup is needed. */
export function hasAnyTemplates(): boolean {
  const n = db.getFirstSync<{ n: number }>(
    'SELECT (SELECT COUNT(*) FROM templates) + (SELECT COUNT(*) FROM stretch_templates) + (SELECT COUNT(*) FROM hiit_templates) AS n',
  );
  return (n?.n ?? 0) > 0;
}
