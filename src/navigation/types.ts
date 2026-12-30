import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { ActivitySport, Sport } from '../domain/run';

export type PickerTarget = { kind: 'day'; date: string } | { kind: 'template'; templateId: number };

export type StretchPickerTarget = { kind: 'template'; templateId: number } | { kind: 'day'; date: string };

export type HiitTarget = { kind: 'template'; templateId: number } | { kind: 'day'; date: string };
export type HiitBlockPreset = { name: string; kind: 'interval' | 'steady'; workSeconds: number; restSeconds: number; rounds: number };

/** Which tab a calendar belongs to: it marks and previews only that tab's logs. */
export type CalendarKind = 'workout' | 'stretch' | 'hiit';
/** What the calendar can show: each tab's logs, and yoga from the watch, which has no tab of its own. */
export type CalendarMark = CalendarKind | 'yoga';

export type RootStackParamList = {
  Tabs: undefined;
  /** First-run welcome screen; its Begin button opens setup. */
  Landing: undefined;
  /**
   * The setup flow. `again` means it was re-opened rather than being the first run; `only` jumps
   * straight into one tab's questions, for the "build me a plan" entry points.
   */
  Onboarding: { again?: boolean; only?: 'workout' | 'stretch' | 'hiit' } | undefined;
  Templates: undefined;
  /** `isNew`: just created from "+", discarded again if left without any exercises. */
  TemplateEditor: { templateId: number; isNew?: boolean };
  ExercisePicker: { target: PickerTarget };
  ExerciseForm: { exerciseId?: number };
  /** Add a category to one catalogue (strength categories, stretch body parts or HIIT groups). */
  CategoryForm: { kind: 'exercise' | 'stretch' | 'hiit' };
  /** The blocks of plans for one tab; only the active one shows up on the day. */
  Schedules: { kind: 'workout' | 'stretch' | 'hiit' };
  StretchTemplates: undefined;
  StretchTemplateEditor: { templateId: number; isNew?: boolean };
  StretchPicker: { target: StretchPickerTarget };
  StretchForm: { stretchId?: number };
  /** Edit the hold time of one stretch in a routine ('template') or a logged day ('day'). */
  StretchItemForm: { kind: 'template' | 'day'; itemId: number };
  HiitTemplates: undefined;
  HiitTemplateEditor: { templateId: number; isNew?: boolean };
  /** Add/edit one HIIT block in a routine ('template') or a logged day ('day'). */
  /** A new block starts from the exercise catalogue; `preset` carries the picked exercise's usual shape. */
  HiitExercisePicker: { target: HiitTarget };
  HiitExerciseForm: { exerciseId?: number };
  HiitBlockForm: { target: HiitTarget; itemId?: number; preset?: HiitBlockPreset };
  Calendar: { kind: CalendarKind };
  /** Progress over time: one exercise, or every strength session when no id is given. */
  Progress: { exerciseId?: number };
  TimerSettings: undefined;
  /** Credits for the bundled artwork; the exercise drawings' licence requires it. */
  About: undefined;
  /**
   * Export everything as a CSV, or read one back in. `restore` is the welcome screen's way in:
   * a successful import there counts as setup done and opens the app.
   */
  Data: { restore?: boolean } | undefined;
  /** Recording a run (or the one in progress). */
  /** Record a run or a ride; the sport is ignored while one is already being recorded. */
  Run: { sport?: Sport } | undefined;
  RunSummary: { runId: number };
  RunHistory: { sport?: ActivitySport } | undefined;
  /** Connect intervals.icu, whose runs, rides and cardio are imported into `runs`. */
  Intervals: undefined;
  /** Your profile and your friends' weeks. */
  Social: undefined;
};

export type TabParamList = {
  Workout: undefined;
  Stretches: undefined;
  Cardio: undefined;
};

export type RootScreenProps<T extends keyof RootStackParamList> = NativeStackScreenProps<RootStackParamList, T>;

declare global {
  // Lets `useNavigation()` know about our routes without passing generics everywhere.
  namespace ReactNavigation {
    interface RootParamList extends RootStackParamList {}
  }
}
