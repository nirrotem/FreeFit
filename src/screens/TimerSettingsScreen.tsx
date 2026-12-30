import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { DurationStepper } from '../components/DurationStepper';
import { IconButton } from '../components/IconButton';
import { PrimaryButton } from '../components/PrimaryButton';
import { ScreenHeader } from '../components/ScreenHeader';
import { useLiveQuery } from '../db/live';
import {
  getFinalSetRestOn,
  getFinalSetRestSeconds,
  getGarminOn,
  getRestSeconds,
  getSupersetRestSeconds,
  getVoiceOn,
  setFinalSetRestOn,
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
import { WATCH_PLAN_PROTOCOL } from '../domain/watchMessages';
import { garminSupported, switchGarmin, useGarminStatus, type GarminStatus } from '../watch/garmin';

const PRESETS = [60, 90, 120, 180, 240, 300];
const SUPERSET_PRESETS = [60, 90, 120, 150, 180];
const FINAL_PRESETS = [60, 90, 120, 150, 180];

/** Where the link to the watch stands, and what to do about it if it doesn't. */
function describeGarmin({ state, watch, connected, delivery, appVersion }: GarminStatus): string {
  if (state === 'no-garmin-connect') return 'Install Garmin Connect on this phone and pair your watch in it.';
  if (state === 'old-garmin-connect') return 'Garmin Connect on this phone is too old: update it.';
  if (state === 'error') return "Can't reach Garmin Connect. The next timer tries again.";
  if (state !== 'ready') return 'Connecting to Garmin Connect…';
  if (!watch) return 'No watch is paired in Garmin Connect.';
  if (!connected) return `${watch} is out of reach.`;
  if (delivery === 'failed') return `${watch} didn't take the last message. Is FreeFit installed on it?`;
  if (appVersion === 0) return `${watch} is connected. Open FreeFit on it to see the workout.`;
  if (appVersion < WATCH_PLAN_PROTOCOL) return `FreeFit on ${watch} is an older version that only shows the timer. Copy the new one to it.`;
  return `Connected to FreeFit on ${watch}.`;
}

/** Long-press target of the header timer: default rest length and the alert tone. */
export function TimerSettingsScreen({ navigation }: RootScreenProps<'TimerSettings'>) {
  const garminStatus = useGarminStatus();
  const { seconds, supersetSeconds, finalOn, finalSeconds, tone, voice, garmin } = useLiveQuery(() => ({
    seconds: getRestSeconds(),
    supersetSeconds: getSupersetRestSeconds(),
    finalOn: getFinalSetRestOn(),
    finalSeconds: getFinalSetRestSeconds(),
    tone: currentTone(),
    voice: getVoiceOn(),
    garmin: getGarminOn(),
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
          <Text style={styles.label}>Between exercises</Text>
          <View style={styles.voiceRow}>
            <Text style={styles.voiceText}>Rest after the last set of an exercise, when you're moving on to the next one.</Text>
            <Switch value={finalOn} onValueChange={setFinalSetRestOn} trackColor={{ true: colors.accent }} accessibilityLabel="rest between exercises" />
          </View>
          {finalOn ? (
            <DurationStepper seconds={finalSeconds} onChange={setFinalSetRestSeconds} step={15} presets={FINAL_PRESETS} />
          ) : (
            <Text style={styles.hint}>Off: the last set of an exercise starts no timer.</Text>
          )}
        </View>

        <View style={styles.section}>
          <Text style={styles.label}>Superset rest</Text>
          <Text style={styles.hint}>Replaces the normal rest when you tick a set inside a superset. Its very last set counts as moving on to the next exercise.</Text>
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

        {garminSupported ? (
          <View style={styles.section}>
            <Text style={styles.label}>Garmin watch</Text>
            <View style={styles.voiceRow}>
              <Text style={styles.voiceText}>The workout and the rest timer on the watch. A set ticked there is ticked here too.</Text>
              <Switch value={garmin} onValueChange={switchGarmin} trackColor={{ true: colors.accent }} accessibilityLabel="workout on the Garmin watch" />
            </View>
            {garmin ? <Text style={styles.hint}>{describeGarmin(garminStatus)}</Text> : null}
          </View>
        ) : null}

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
