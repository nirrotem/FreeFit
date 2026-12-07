import { useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { CategoryChips } from '../components/CategoryChips';
import { MuscleDetail } from '../components/MuscleDetail';
import { IconButton } from '../components/IconButton';
import { confirm } from '../components/menu';
import { PrimaryButton } from '../components/PrimaryButton';
import { ScreenHeader } from '../components/ScreenHeader';
import { createExercise, deleteExercise, getExercise, updateExercise } from '../db/repo/exercises';
import type { Category } from '../domain/categories';
import { measureFor, type Measure } from '../domain/measure';
import type { RootScreenProps } from '../navigation/types';
import { colors, radius, spacing } from '../theme';

const MEASURES: { value: Measure; label: string; hint: string }[] = [
  { value: 'reps', label: 'Reps', hint: 'Counted: weight × reps per set.' },
  { value: 'time', label: 'Time', hint: 'Timed: each set is a length of time, with a clock you can start from the set.' },
];

export function ExerciseFormScreen({ navigation, route }: RootScreenProps<'ExerciseForm'>) {
  const { exerciseId } = route.params;
  const existing = exerciseId !== undefined ? getExercise(exerciseId) : null;
  const [name, setName] = useState(existing?.name ?? '');
  const [category, setCategory] = useState<Category | null>(existing?.category ?? null);
  // Follows the name and category (Cardio and holds are timed) until it is picked by hand.
  const [chosen, setChosen] = useState<Measure | null>(existing?.measure ?? null);
  const measure = chosen ?? measureFor(name, category ?? '');

  const save = () => {
    if (!name.trim()) return Alert.alert('Name required', 'Give the exercise a name.');
    if (!category) return Alert.alert('Category required', 'Pick a category for the exercise.');
    if (existing) updateExercise(existing.id, name, category, measure);
    else createExercise(name, category, measure);
    navigation.goBack();
  };

  const remove = () =>
    confirm(
      'Delete exercise?',
      'It will be removed from every template and all logged sets for it will be deleted.',
      'Delete',
      () => {
        deleteExercise(existing!.id);
        navigation.goBack();
      },
    );

  return (
    <View style={styles.screen}>
      <ScreenHeader
        modal
        left={<IconButton name="close" size={28} onPress={() => navigation.goBack()} accessibilityLabel="close" />}
        title={existing ? 'Edit Exercise' : 'New Exercise'}
        right={
          <Pressable onPress={save} hitSlop={10} accessibilityRole="button">
            <Text style={styles.save}>Save</Text>
          </Pressable>
        }
      />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.field}>
          <Text style={styles.label}>Name</Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="e.g. Incline Dumbbell Press"
            placeholderTextColor={colors.textMuted}
            autoFocus={!existing}
            autoCapitalize="words"
            returnKeyType="done"
            onSubmitEditing={save}
            style={styles.input}
          />
        </View>

        <View style={styles.field}>
          <Text style={styles.label}>Category</Text>
        </View>
        <CategoryChips
          selected={category ? [category] : []}
          onToggle={setCategory}
          // Cardio belongs to the Cardio tab; an old cardio exercise still shows where it is filed.
          hide={category === 'Cardio' ? [] : ['Cardio']}
          onAdd={() => navigation.navigate('CategoryForm', { kind: 'exercise' })}
        />
        <View style={styles.field}>
          <Text style={styles.label}>Measured in</Text>
          <View style={styles.segments}>
            {MEASURES.map((m) => {
              const on = m.value === measure;
              return (
                <Pressable
                  key={m.value}
                  onPress={() => setChosen(m.value)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  style={[styles.segment, on && styles.segmentOn]}
                >
                  <Text style={[styles.segmentText, on && styles.segmentTextOn]}>{m.label}</Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={styles.hint}>{MEASURES.find((m) => m.value === measure)!.hint}</Text>
        </View>

        {/* Updates as you type, so renaming an exercise shows what it will be read as. */}
        <MuscleDetail name={name} category={category ?? undefined} />

        {existing ? <PrimaryButton label="Delete exercise" icon="trash-outline" variant="danger" onPress={remove} /> : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { paddingVertical: spacing.md, gap: spacing.xl, paddingBottom: spacing.xl * 2 },
  save: { color: colors.accent, fontSize: 17, fontWeight: '600' },
  field: { paddingHorizontal: spacing.md, gap: spacing.sm },
  label: { color: colors.textMuted, fontSize: 13, fontWeight: '600', textTransform: 'uppercase' },
  segments: { flexDirection: 'row', backgroundColor: colors.card, borderRadius: radius.sm, padding: 2 },
  segment: { flex: 1, paddingVertical: spacing.sm, alignItems: 'center', borderRadius: radius.sm - 2 },
  segmentOn: { backgroundColor: colors.border },
  segmentText: { color: colors.textMuted, fontSize: 15, fontWeight: '600' },
  segmentTextOn: { color: colors.text },
  hint: { color: colors.textMuted, fontSize: 13 },
  input: {
    color: colors.text,
    fontSize: 20,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
});
