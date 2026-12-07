import { useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import { ScrollViewContainer } from 'react-native-reorderable-list';
import { DraggableCards } from '../components/DraggableCards';
import { DragHint } from '../components/DragHint';
import { EmptyState } from '../components/EmptyState';
import { ExerciseCard } from '../components/ExerciseCard';
import { IconButton } from '../components/IconButton';
import { confirm, showMenu } from '../components/menu';
import { AddRow } from '../components/AddRow';
import { ProgressionPicker } from '../components/ProgressionPicker';
import { VarietyPicker } from '../components/VarietyPicker';
import { ScreenHeader } from '../components/ScreenHeader';
import { SetRow } from '../components/SetRow';
import { SupersetGroup } from '../components/SupersetGroup';
import { supersetMenuOptions, tableSuperset } from '../components/supersetMenu';
import { joinNotes, restMenuOptions, restNote } from '../components/restMenu';
import { RestPicker } from '../components/RestPicker';
import { useLiveQuery } from '../db/live';
import { getRestSeconds } from '../db/repo/settings';
import {
  addTemplateSet,
  deleteTemplate,
  getTemplate,
  getTemplateExercises,
  removeTemplateExercise,
  removeTemplateSet,
  renameTemplate,
  setAutoOrder,
  setProgression,
  setOrder,
  setProgressionRule,
  setRepRange,
  setExerciseVariety,
  setTemplateExerciseRest,
  swapTemplateExercise,
  updateTemplateSet,
  type TemplateExercise,
} from '../db/repo/templates';
import { lastRunOf } from '../db/repo/variety';
import { offerSwap } from '../components/swapMenu';
import { linkMenuOptions, linkNote } from '../components/linkMenu';
import { todayKey } from '../domain/dates';
import { groupBySuperset } from '../domain/ordering';
import type { RootScreenProps } from '../navigation/types';
import { useDiscardIfEmpty } from '../navigation/useDiscardIfEmpty';
import { tipDone } from '../state/tips';
import { colors, radius, spacing } from '../theme';

export function TemplateEditorScreen({ navigation, route }: RootScreenProps<'TemplateEditor'>) {
  const { templateId, isNew } = route.params;
  const { template, exercises, defaultRest } = useLiveQuery(
    () => ({ template: getTemplate(templateId), exercises: getTemplateExercises(templateId), defaultRest: getRestSeconds() }),
    [templateId],
  );
  useDiscardIfEmpty(navigation, !!isNew, exercises.length === 0, () => deleteTemplate(templateId));
  // Name is kept locally so typing isn't round-tripped through the database on every keystroke.
  const [name, setName] = useState(template?.name ?? '');
  const [expandedSetId, setExpandedSetId] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);

  const onChangeName = (value: string) => {
    setName(value);
    if (value.trim()) renameTemplate(templateId, value.trim());
  };

  const remove = () =>
    confirm('Delete template?', 'Workouts already logged from it are kept.', 'Delete', () => {
      deleteTemplate(templateId);
      navigation.goBack();
    });

  const swap = (ex: TemplateExercise) =>
    offerSwap(ex, Math.max(0, ...ex.sets.map((s) => s.targetWeight)), (sw) =>
      swapTemplateExercise(
        ex.id,
        { exerciseId: sw.to.exerciseId, repMin: sw.repMin, repMax: sw.repMax },
        { weight: sw.weight, reps: sw.reps },
        { from: sw.from, since: todayKey(), progressedFrom: lastRunOf(templateId) },
      ),
    );

  const exerciseMenu = (ex: TemplateExercise) =>
    showMenu(ex.exerciseName, [
      { label: 'Add set', onPress: () => addTemplateSet(ex.id) },
      { label: 'Swap for a similar one…', onPress: () => swap(ex) },
      ...restMenuOptions({ templateExerciseId: ex.id, exerciseName: ex.exerciseName }),
      ...supersetMenuOptions(
        { id: ex.id, name: ex.exerciseName, supersetGroup: ex.supersetGroup },
        exercises.map((e) => ({ id: e.id, name: e.exerciseName, supersetGroup: e.supersetGroup })),
        tableSuperset('template_exercises'),
      ),
      ...linkMenuOptions(ex.id, ex.exerciseName, ex.linkedWith),
      { label: 'Remove exercise', destructive: true, onPress: () => removeTemplateExercise(ex.id) },
    ]);

  if (!template) return null;

  /** One exercise. `drag` lifts its card: holding the name or any set does. */
  const card = (ex: TemplateExercise, flush: boolean, drag: () => void) => (
    <ExerciseCard
      key={ex.id}
      title={ex.exerciseName}
      category={ex.category}
      note={joinNotes(restNote(ex.restSeconds), linkNote(ex.linkedWith))}
      onMenu={() => exerciseMenu(ex)}
      onLongPress={drag}
      flush={flush}
    >
      {ex.sets.map((set, setIndex) => (
        <SetRow
          key={set.id}
          onLongPress={drag}
          index={setIndex}
          weight={set.targetWeight}
          reps={set.targetReps}
          done={false}
          showCheckbox={false}
          measure={ex.measure}
          category={ex.category}
          tips={ex.id === exercises[0]?.id && setIndex === 0 ? { edit: 'editorSet' } : undefined}
          expanded={expandedSetId === set.id}
          onPress={() => {
            tipDone('editorSet');
            setExpandedSetId((cur) => (cur === set.id ? null : set.id));
          }}
          onToggleDone={() => {}}
          onChangeWeight={(targetWeight) => updateTemplateSet(set.id, { targetWeight })}
          onChangeReps={(targetReps) => updateTemplateSet(set.id, { targetReps })}
          onRemove={() => {
            setExpandedSetId(null);
            removeTemplateSet(set.id);
          }}
        />
      ))}
      <Pressable onPress={() => addTemplateSet(ex.id)} style={styles.addSetRow}>
        <Text style={styles.addSetText}>+ Add set</Text>
      </Pressable>
      {/* Progression counts reps; a timed exercise moves on when a set beats its time instead. */}
      {ex.measure === 'time' ? (
        <Text style={styles.timedNote}>Timed. Beat a time on the day and the template takes the new one.</Text>
      ) : (
        <ProgressionPicker
          progression={ex.progression}
          increment={ex.increment}
          everyRuns={ex.everyRuns}
          repMin={ex.repMin}
          repMax={ex.repMax}
          bodyweight={ex.sets.length > 0 && ex.sets.every((s) => s.targetWeight === 0)}
          linkedWith={ex.linkedWith}
          onChangeMode={(mode) => setProgression(ex.id, mode)}
          onChangeRule={(rule) => setProgressionRule(ex.id, rule)}
          onChangeRange={(repMin, repMax) => setRepRange(ex.id, repMin, repMax)}
        />
      )}
      <RestPicker seconds={ex.restSeconds} fallback={defaultRest} onChange={(n) => setTemplateExerciseRest(ex.id, n)} />
      {ex.measure === 'reps' ? <VarietyPicker every={ex.varietyEvery} onChange={(n) => setExerciseVariety(ex.id, n)} /> : null}
    </ExerciseCard>
  );

  return (
    <View style={styles.screen}>
      <ScreenHeader
        left={<IconButton name="chevron-back" size={28} onPress={() => navigation.goBack()} accessibilityLabel="back" />}
        title={name || 'Template'}
        right={
          <IconButton
            name="ellipsis-horizontal-circle-outline"
            onPress={() => showMenu(template.name, [{ label: 'Delete template', destructive: true, onPress: remove }])}
            accessibilityLabel="template options"
          />
        }
      />
      <ScrollViewContainer contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        <View style={styles.field}>
          <Text style={styles.label}>Name</Text>
          <TextInput
            value={name}
            onChangeText={onChangeName}
            placeholder="e.g. Push"
            placeholderTextColor={colors.textMuted}
            selectTextOnFocus
            returnKeyType="done"
            style={styles.input}
          />
        </View>

        <View style={styles.toggleRow}>
          <View style={styles.toggleText}>
            <Text style={styles.toggleLabel}>Auto order</Text>
            <Text style={styles.toggleHint}>Start one exercise further along each workout, so the same one isn't always last when you're tired.</Text>
          </View>
          <Switch value={template.autoOrder} onValueChange={(on) => setAutoOrder(templateId, on)} trackColor={{ true: colors.accent }} accessibilityLabel="auto order" />
        </View>

        {exercises.length === 0 ? (
          <EmptyState icon="barbell-outline" title="No exercises yet" hint="Add exercises, then tap a set to set its weight and reps." />
        ) : (
          <DragHint dragging={dragging} style={styles.hint} drop="Drop it where you want it. Supersets move together." hint="Tap a set to edit its target weight and reps. Hold an exercise to drag it into place; use its ⋯ menu to superset it with another." />
        )}

        <DraggableCards
          onDragChange={setDragging}
          onReorder={(ids) => setOrder('template_exercises', ids)}
          cards={groupBySuperset(exercises).map((unit) => ({
            ids: unit.items.map((e) => e.id),
            render: (_dragging, drag) =>
              unit.items.length > 1 ? <SupersetGroup>{unit.items.map((ex) => card(ex, true, drag))}</SupersetGroup> : card(unit.items[0], false, drag),
          }))}
        />
        <AddRow label="Add exercise" onAdd={() => navigation.navigate('ExercisePicker', { target: { kind: 'template', templateId } })} />
      </ScrollViewContainer>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { paddingVertical: spacing.md, gap: spacing.md, paddingBottom: spacing.xl * 2 },
  field: { paddingHorizontal: spacing.md, gap: spacing.xs },
  label: { color: colors.textMuted, fontSize: 13, fontWeight: '600', textTransform: 'uppercase' },
  hint: { color: colors.textMuted, fontSize: 13, paddingHorizontal: spacing.md },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    marginHorizontal: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.card,
  },
  toggleText: { flex: 1, gap: 2 },
  pressed: { opacity: 0.7 },
  toggleLabel: { color: colors.text, fontSize: 16, fontWeight: '600' },
  toggleHint: { color: colors.textMuted, fontSize: 13 },
  input: {
    color: colors.text,
    fontSize: 20,
    fontWeight: '600',
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  addSetRow: { paddingVertical: spacing.md, alignItems: 'center', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  addSetText: { color: colors.accent, fontSize: 16, fontWeight: '600' },
  timedNote: {
    color: colors.textMuted,
    fontSize: 13,
    padding: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
});
