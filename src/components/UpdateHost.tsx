import { Ionicons } from '@expo/vector-icons';
import * as Updates from 'expo-updates';
import { useEffect, useState } from 'react';
import { AppState, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRun } from '../run/tracker';
import { useTimer } from '../timer/store';
import { colors, radius, spacing } from '../theme';

/**
 * How new versions reach the phone (see .github/workflows/android-apk.yml):
 * - A JavaScript-only change is published as an EAS Update. The app downloads it on launch (and
 *   here, whenever it comes back to the foreground) and offers a restart to switch to it; it is
 *   applied at the next launch anyway.
 * - A native change needs a new APK. Each APK release carries `runtime.txt`, the runtime version
 *   it was built for; when the newest one differs from this build's, the app offers the download.
 */
const RELEASES = 'https://github.com/nirrotem/FreeFit/releases/latest/download';
const APK_URL = `${RELEASES}/FreeFit.apk`;
const RUNTIME_URL = `${RELEASES}/runtime.txt`;
/** Coming back to the app more often than this doesn't check again. */
const RECHECK_MS = 2 * 60_000;

/** Nothing in Expo Go or a development build: updates only run in a release APK. */
export function UpdateHost() {
  return Updates.isEnabled ? <UpdateBanner /> : null;
}

function UpdateBanner() {
  const { isUpdatePending } = Updates.useUpdates();
  const [apkNeeded, setApkNeeded] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const insets = useSafeAreaInsets();
  // A restart drops a running timer or GPS recording, so wait until neither is going.
  const timer = useTimer();
  const run = useRun();
  const busy = timer.running || run.status !== 'idle';

  useEffect(() => {
    // The launch itself already asked for a JavaScript update (expo-updates' ON_LOAD check).
    let lastCheck = Date.now();
    checkApk().then(setApkNeeded);
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active' || Date.now() - lastCheck < RECHECK_MS) return;
      lastCheck = Date.now();
      fetchUpdate();
      checkApk().then(setApkNeeded);
    });
    return () => sub.remove();
  }, []);

  if (dismissed || busy || !(apkNeeded || isUpdatePending)) return null;

  const [text, action, onPress] = apkNeeded
    ? ['New app version to install', 'Download', () => Linking.openURL(APK_URL)]
    : ['Update ready', 'Restart', () => Updates.reloadAsync({ reloadScreenOptions: { backgroundColor: colors.bg, spinner: { color: colors.accent } } })];

  return (
    <View style={[styles.wrap, { top: insets.top + spacing.xs }]} pointerEvents="box-none">
      <View style={styles.pill}>
        <Pressable style={styles.main} onPress={onPress} accessibilityRole="button">
          <Ionicons name={apkNeeded ? 'download-outline' : 'refresh'} size={16} color={colors.accent} />
          <Text style={styles.text}>{text}</Text>
          <Text style={styles.action}>{action}</Text>
        </Pressable>
        <Pressable onPress={() => setDismissed(true)} hitSlop={10} accessibilityLabel="hide">
          <Ionicons name="close" size={16} color={colors.textMuted} />
        </Pressable>
      </View>
    </View>
  );
}

/** Download a newer JavaScript update if there is one; `useUpdates` then reports it pending. */
async function fetchUpdate() {
  try {
    const { isAvailable } = await Updates.checkForUpdateAsync();
    if (isAvailable) await Updates.fetchUpdateAsync();
  } catch {
    // Offline, or the server didn't answer: the next launch tries again.
  }
}

/** Whether the newest APK on GitHub was built for a different runtime than this one. */
async function checkApk(): Promise<boolean> {
  try {
    const res = await fetch(RUNTIME_URL, { cache: 'no-store' });
    if (!res.ok) return false;
    const latest = (await res.text()).trim();
    return /^[0-9a-f]{40}$/.test(latest) && latest !== Updates.runtimeVersion;
  } catch {
    return false;
  }
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.cardHeader,
    borderColor: colors.border,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.lg,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    elevation: 6,
  },
  main: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  text: { color: colors.text, fontSize: 14 },
  action: { color: colors.accent, fontSize: 14, fontWeight: '600' },
});
