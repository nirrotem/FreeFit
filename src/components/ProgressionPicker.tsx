import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { describeAuto, describeLinear } from '../domain/progressionCore';
import { colors, radius, spacing } from '../theme';

type Mode = 'auto' | 'linear' | 'none';

type Props = {
  /** 'none' when the switch is off; otherwise which rule it runs (reps then weight, or weight only). */
  progression: Mode;
  increment: number;
  everyRuns: number;
  repMin: number | null;
  repMax: number | null;
  /** True when every set target is 0 kg (bodyweight): progression then adds reps only. */
  bodyweight: boolean;
  /** Other templates this exercise is linked with: the rule and the numbers are shared with them. */
  linkedWith?: string | null;
  /** Switch off ('none'), on ('auto'), or between the two rules. */
  onChangeMode: (mode: Mode) => void;
  onChangeRule: (rule: { increment?: number; everyRuns?: number }) => void;
  onChangeRange: (repMin: number, repMax: number) => void;
};

const MAX_REPS = 30;
const EVERY = [1, 2, 3, 4];
const everyLabel = (n: number) => (n === 1 ? 'Every run' : `${n} runs`);
const MODES: { mode: 'auto' | 'linear'; label: string }[] = [
  { mode: 'auto', label: 'Reps, then weight' },
  { mode: 'linear', label: 'Weight only' },
];

/** Per-exercise overload rule shown at the bottom of a template exercise card. */
export function ProgressionPicker({ progression, increment, everyRuns, repMin, repMax, bodyweight, linkedWith, onChangeMode, onChangeRule, onChangeRange }: Props) {
  const on = progression !== 'none';
  const linear = progression === 'linear';
  const min = repMin ?? 8;
  const max = repMax ?? 12;
  // The range is written to the database and read back on the next render, and a quick second
  // tap can land before that render. Steps work from what was last written so none is lost.
  const range = useRef({ min, max });
  range.current = { min, max };
  const setRange = (lo: number, hi: number) => {
    range.current = { min: lo, max: hi };
    onChangeRange(lo, hi);
  };
  const stepMin = (delta: number) => {
    const lo = Math.min(MAX_REPS - 1, Math.max(1, range.current.min + delta));
    setRange(lo, Math.min(MAX_REPS, Math.max(lo + 1, range.current.max)));
  };
  const stepMax = (delta: number) => {
    const hi = Math.min(MAX_REPS, Math.max(2, range.current.max + delta));
    setRange(Math.min(range.current.min, hi - 1), hi);
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.headerRow}>
        <Text style={styles.label}>Progression</Text>
        <Switch value={on} onValueChange={(next) => onChangeMode(next ? 'auto' : 'none')} trackColor={{ true: colors.accent }} accessibilityLabel="progression" />
      </View>

      {on ? (
        <>
          <View style={styles.chips}>
            {MODES.map(({ mode, label }) => {
              const active = mode === progression;
              return (
                <Pressable
                  key={mode}
                  onPress={() => onChangeMode(mode)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  style={({ pressed }) => [styles.chip, active && styles.chipActive, pressed && styles.pressed]}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={styles.hint}>
            {linear ? describeLinear({ increment, everyRuns }) : describeAuto({ increment, everyRuns, repMin: min, repMax: max }, bodyweight)}
          </Text>

          {linear ? null : (
            <View style={styles.row}>
              <Text style={styles.rowLabel}>Reps</Text>
              <MiniStepper value={min} onStep={stepMin} />
              <Text style={styles.rowLabel}>to</Text>
              <MiniStepper value={max} onStep={stepMax} />
            </View>
          )}

          <View style={styles.row}>
            <Text style={styles.rowLabel}>Add</Text>
            <KgInput value={increment} onChange={(n) => onChangeRule({ increment: n })} />
            <Text style={styles.rowLabel}>{linear ? 'kg, reps stay the same' : 'kg at the top of the range'}</Text>
          </View>

          <View style={styles.row}>
            <Text style={styles.rowLabel}>Step</Text>
            <View style={styles.chips}>
              {EVERY.map((n) => {
                const active = n === everyRuns;
                return (
                  <Pressable key={n} onPress={() => onChangeRule({ everyRuns: n })} style={({ pressed }) => [styles.chip, active && styles.chipActive, pressed && styles.pressed]}>
                    <Text style={[styles.chipText, active && styles.chipTextActive]}>{everyLabel(n)}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </>
      ) : (
        <Text style={styles.hint}>Targets only change when you edit them, or when you beat a set on the day.</Text>
      )}
      {linkedWith ? (
        <Text style={styles.hint}>
          Linked with {linkedWith}: sets, targets and this rule are shared, and a good run in either one moves both. Unlink from the ⋯ menu.
        </Text>
      ) : null}
    </View>
  );
}

const format = (n: number) => String(Math.round(n * 100) / 100);

/** Free-typed kg step: keeps whatever is being typed, and writes through whenever it parses. */
function KgInput({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const [text, setText] = useState(format(value));
  const [editing, setEditing] = useState(false);
  const shown = editing ? text : format(value);

  const type = (next: string) => {
    setText(next);
    const n = Number(next.replace(',', '.'));
    if (next.trim() !== '' && Number.isFinite(n) && n >= 0) onChange(n);
  };

  return (
    <TextInput
      value={shown}
      onChangeText={type}
      onFocus={() => {
        setText(format(value));
        setEditing(true);
      }}
      onBlur={() => {
        setEditing(false);
        // An empty or junk box falls back to what is stored rather than silently meaning zero.
        if (!Number.isFinite(Number(text.replace(',', '.'))) || text.trim() === '') setText(format(value));
      }}
      keyboardType="decimal-pad"
      selectTextOnFocus
      returnKeyType="done"
      accessibilityLabel="weight step in kg"
      style={styles.kgInput}
    />
  );
}

function MiniStepper({ value, onStep }: { value: number; onStep: (delta: number) => void }) {
  return (
    <View style={styles.mini}>
      <Pressable onPress={() => onStep(-1)} hitSlop={6} style={({ pressed }) => [styles.miniBtn, pressed && styles.pressed]}>
        <Text style={styles.miniBtnText}>−</Text>
      </Pressable>
      <Text style={styles.miniValue}>{value}</Text>
      <Pressable onPress={() => onStep(1)} hitSlop={6} style={({ pressed }) => [styles.miniBtn, pressed && styles.pressed]}>
        <Text style={styles.miniBtnText}>+</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: spacing.md, gap: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { color: colors.textMuted, fontSize: 13, fontWeight: '600', textTransform: 'uppercase' },
  hint: { color: colors.textMuted, fontSize: 13, lineHeight: 18 },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm },
  rowLabel: { color: colors.textMuted, fontSize: 14 },
  pressed: { opacity: 0.6 },
  mini: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  miniBtn: { width: 30, height: 30, borderRadius: radius.sm, backgroundColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  miniBtnText: { color: colors.text, fontSize: 20, lineHeight: 24, fontWeight: '600' },
  miniValue: { minWidth: 34, textAlign: 'center', color: colors.text, fontSize: 17, fontWeight: '700', fontVariant: ['tabular-nums'] },
  kgInput: {
    minWidth: 68,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.sm,
    backgroundColor: colors.bg,
    color: colors.text,
    fontSize: 17,
    fontWeight: '700',
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: radius.sm, backgroundColor: colors.bg, borderWidth: 1, borderColor: 'transparent' },
  chipActive: { borderColor: colors.accent },
  chipText: { color: colors.text, fontSize: 14 },
  chipTextActive: { color: colors.accent },
});
