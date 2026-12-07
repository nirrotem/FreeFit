import { useRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { formatDuration } from '../domain/dates';
import { colors, radius, spacing } from '../theme';

const CHIPS = [60, 90, 120, 180, 240];
const STEP = 15;
const MIN = 5;

/**
 * Rest between sets for one exercise in one template, under its progression rule: the timer's
 * default, or a length of its own (chips for the usual ones, ±15 s for anything else).
 */
export function RestPicker({ seconds, fallback, onChange }: { seconds: number | null; fallback: number; onChange: (seconds: number | null) => void }) {
  // The value comes back from the database a render later than a quick second tap, so the
  // buttons step from what was last written.
  const latest = useRef(seconds);
  latest.current = seconds;
  const step = (delta: number) => {
    const next = Math.max(MIN, (latest.current ?? fallback) + delta);
    latest.current = next;
    onChange(next);
  };
  const own = seconds !== null;
  return (
    <View style={styles.wrap}>
      <Text style={styles.label}>Rest between sets</Text>
      <Text style={styles.hint}>
        {own
          ? 'In this workout only: the same exercise in another workout keeps its own.'
          : `The rest timer's default (${formatDuration(fallback)}), set by holding the timer.`}
      </Text>
      <View style={styles.chips}>
        <Chip label="Default" on={!own} onPress={() => onChange(null)} />
        {CHIPS.map((n) => (
          <Chip key={n} label={formatDuration(n)} on={seconds === n} onPress={() => onChange(n)} />
        ))}
      </View>
      <View style={styles.stepRow}>
        <Pressable onPress={() => step(-STEP)} hitSlop={6} accessibilityLabel="less rest" style={({ pressed }) => [styles.btn, pressed && styles.pressed]}>
          <Text style={styles.btnText}>−</Text>
        </Pressable>
        <Text style={[styles.value, !own && styles.valueDefault]}>{formatDuration(seconds ?? fallback)}</Text>
        <Pressable onPress={() => step(STEP)} hitSlop={6} accessibilityLabel="more rest" style={({ pressed }) => [styles.btn, pressed && styles.pressed]}>
          <Text style={styles.btnText}>+</Text>
        </Pressable>
      </View>
    </View>
  );
}

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected: on }}
      style={({ pressed }) => [styles.chip, on && styles.chipOn, pressed && styles.pressed]}
    >
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

// The same look as the variety setting below it.
const styles = StyleSheet.create({
  wrap: { padding: spacing.md, gap: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  label: { color: colors.textMuted, fontSize: 13, fontWeight: '600', textTransform: 'uppercase' },
  hint: { color: colors.textMuted, fontSize: 13, lineHeight: 18 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: radius.sm, backgroundColor: colors.bg, borderWidth: 1, borderColor: 'transparent' },
  chipOn: { borderColor: colors.accent },
  chipText: { color: colors.text, fontSize: 14 },
  chipTextOn: { color: colors.accent },
  stepRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  btn: { width: 36, height: 32, borderRadius: radius.sm, backgroundColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  btnText: { color: colors.text, fontSize: 20, lineHeight: 24, fontWeight: '600' },
  value: { minWidth: 56, textAlign: 'center', color: colors.text, fontSize: 17, fontWeight: '600', fontVariant: ['tabular-nums'] },
  valueDefault: { color: colors.textMuted },
  pressed: { opacity: 0.6 },
});
