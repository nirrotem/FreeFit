import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { DurationStepper } from '../components/DurationStepper';
import { IconButton } from '../components/IconButton';
import { PrimaryButton } from '../components/PrimaryButton';
import { ScreenHeader } from '../components/ScreenHeader';
import { useLiveQuery } from '../db/live';
import {
  getFinalSetRestSeconds,
  getRestSeconds,
  getSupersetRestSeconds,
  getVoiceOn,
  setFinalSetRestSeconds,
  setRestSeconds,
  setSupersetRestSeconds,
  setTimerTone,
  setVoiceOn,
} from '../db/repo/settings';
import type { RootScreenProps } from '../navigation/types';
import { colors, radius, spacing } from '../theme';
import { say } from '../timer/speech';
import { currentTone, playTone, startTimer } from '../timer/store';
import { TONES } from '../timer/tones';

const PRESETS = [60, 90, 120, 180, 240, 300];
const SUPERSET_PRESETS = [60, 90, 120, 150, 180];
const FINAL_PRESETS = [60, 90, 120, 150, 180];

/** Long-press target of the header timer: default rest length and the alert tone. */
export function TimerSettingsScreen({ navigation }: RootScreenProps<'TimerSettings'>) {
  const { seconds, supersetSeconds, finalSeconds, tone, voice } = useLiveQuery(() => ({
    seconds: getRestSeconds(),
    supersetSeconds: getSupersetRestSeconds(),
    finalSeconds: getFinalSetRestSeconds(),
    tone: currentTone(),
    voice: getVoiceOn(),
  }));
  return (
    <View style={styles.screen}>
      <ScreenHeader
        modal
        left={<IconButton name="close" size={28} onPress={() => navigation.goBack()} accessibilityLabel="close" />}
        title="Rest Timer"
      />
      <ScrollView contentContainerStyle={styles.body}>
        <Text style={styles.hint}>
          Between the sets of an exercise: starts when you tick a set, or when you tap the timer. Each exercise in a workout can have its own: ⋯ on it → Rest time.
        </Text>
        <DurationStepper seconds={seconds} onChange={setRestSeconds} step={15} presets={PRESETS} large />

        <View style={styles.section}>
          <Text style={styles.label}>Final set</Text>
          <Text style={styles.hint}>After the last set of an exercise, when you're moving on to the next one.</Text>
          <DurationStepper seconds={finalSeconds} onChange={setFinalSetRestSeconds} step={15} presets={FINAL_PRESETS} />
        </View>

        <View style={styles.section}>
          <Text style={styles.label}>Superset rest</Text>
          <Text style={styles.hint}>Replaces the normal rest when you tick a set inside a superset (its own last set uses the final-set rest).</Text>
          <DurationStepper seconds={supersetSeconds} onChange={setSupersetRestSeconds} step={15} presets={SUPERSET_PRESETS} />
        </View>

        <View style={styles.section}>
          <Text style={styles.label}>Voice</Text>
          <View style={styles.voiceRow}>
            <Text style={styles.voiceText}>Announce the next stretch, then count you in.</Text>
            <Switch
              value={voice}
              onValueChange={(on) => {
                setVoiceOn(on);
                if (on) say('Voice on');
              }}
              trackColor={{ true: colors.accent }}
              accessibilityLabel="voice announcements"
            />
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.label}>Tone</Text>
          <Text style={styles.hint}>Tap to preview. Plays as a notification when the app is closed or the screen is locked.</Text>
          <View style={styles.tones}>
            {TONES.map((t) => {
              const active = t.id === tone;
              return (
                <Pressable
                  key={t.id}
                  onPress={() => {
                    setTimerTone(t.id);
                    playTone(t.id);
                  }}
                  style={({ pressed }) => [styles.tone, active && styles.toneActive, pressed && styles.pressed]}
                >
                  <Text style={[styles.toneText, active && styles.toneTextActive]}>{t.label}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <PrimaryButton
          label="Start now"
          icon="play"
          onPress={() => {
            startTimer(seconds);
            navigation.goBack();
          }}
        />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  body: { paddingVertical: spacing.xl, gap: spacing.xl, paddingBottom: spacing.xl * 2 },
  hint: { color: colors.textMuted, fontSize: 15, textAlign: 'center', paddingHorizontal: spacing.xl },
  section: { gap: spacing.md },
  voiceRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginHorizontal: spacing.md, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.card },
  voiceText: { flex: 1, color: colors.text, fontSize: 15 },
  label: { color: colors.textMuted, fontSize: 13, fontWeight: '600', textTransform: 'uppercase', paddingHorizontal: spacing.md },
  tones: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: spacing.sm, paddingHorizontal: spacing.md },
  tone: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: radius.sm, backgroundColor: colors.card, borderWidth: 1, borderColor: 'transparent' },
  toneActive: { borderColor: colors.accent, backgroundColor: colors.cardHeader },
  pressed: { opacity: 0.6 },
  toneText: { color: colors.text, fontSize: 16 },
  toneTextActive: { color: colors.accent, fontWeight: '600' },
});
