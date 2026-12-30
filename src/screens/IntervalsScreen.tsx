import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { IconButton } from '../components/IconButton';
import { showMenu } from '../components/menu';
import { PrimaryButton } from '../components/PrimaryButton';
import { ScreenHeader } from '../components/ScreenHeader';
import { useLiveQuery } from '../db/live';
import { importedCount } from '../db/repo/runs';
import { agoLabel } from '../domain/intervals';
import {
  connect,
  DEFAULT_FROM_DAYS,
  disconnect,
  FROM_CHOICES,
  readConnection,
  setFromDays,
  setOtherCardio,
  syncNow,
  useIntervalsProgress,
  useIntervalsSyncing,
  type SyncResult,
} from '../intervals/sync';
import type { RootScreenProps } from '../navigation/types';
import { colors, radius, spacing } from '../theme';

const SETTINGS_URL = 'https://intervals.icu/settings';

/** "3 new · 12 checked", or what went wrong. */
function describe(r: SyncResult | null): string | null {
  if (!r) return null;
  if (r.error) return r.error;
  if (r.added === 0) return 'Nothing new';
  return `${r.added} new ${r.added === 1 ? 'activity' : 'activities'}`;
}

/**
 * Connect intervals.icu and see how the sync is doing. A Garmin (watch, chest strap) uploads to
 * intervals.icu; from there the runs, rides and other cardio come onto the Cardio tab, and yoga onto
 * the Stretching tab, with their heart rate, and keep coming by themselves.
 */
export function IntervalsScreen({ navigation }: RootScreenProps<'Intervals'>) {
  const { conn, count } = useLiveQuery(() => ({ conn: readConnection(), count: importedCount() }));
  const syncing = useIntervalsSyncing();
  const progress = useIntervalsProgress();
  // "Importing 120 of 640…" once the sync knows how many are new; a plain "Syncing…" before.
  const syncingLabel = progress && progress.total > 0 ? `Importing ${progress.done} of ${progress.total}…` : 'Syncing…';
  const longImport = syncing && !!progress && progress.total > 20;
  const [athlete, setAthlete] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [fromDays, setFrom] = useState<number>(DEFAULT_FROM_DAYS);
  const [other, setOther] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const doConnect = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await connect(athlete, apiKey, fromDays, other);
      setApiKey('');
      await syncNow().catch(() => {});
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const doSync = () => {
    syncNow().catch(() => {});
  };

  const askDisconnect = () =>
    showMenu('Disconnect intervals.icu?', [
      { label: 'Disconnect, keep what was imported', onPress: () => void disconnect(false) },
      { label: `Disconnect and remove ${count} imported`, destructive: true, onPress: () => void disconnect(true) },
    ]);

  const fromChips = (value: number, onPick: (days: number) => void) => (
    <View style={styles.chips}>
      {FROM_CHOICES.map((c) => (
        <Pressable
          key={c.days}
          onPress={() => onPick(c.days)}
          accessibilityRole="radio"
          accessibilityState={{ selected: c.days === value }}
          style={[styles.chip, c.days === value && styles.chipOn]}
        >
          <Text style={[styles.chipText, c.days === value && styles.chipTextOn]}>{c.label}</Text>
        </Pressable>
      ))}
    </View>
  );

  const otherRow = (value: boolean, onChange: (on: boolean) => void) => (
    <View style={styles.switchRow}>
      <View style={styles.switchText}>
        <Text style={styles.label}>Other cardio too</Text>
        <Text style={styles.note}>Walks, hikes, the elliptical, rowing, swims, HIIT. Off: runs, rides and yoga only. Strength never comes in.</Text>
      </View>
      <Switch value={value} onValueChange={onChange} />
    </View>
  );

  return (
    <View style={styles.screen}>
      <ScreenHeader
        modal
        left={<IconButton name="close" size={28} onPress={() => navigation.goBack()} accessibilityLabel="close" />}
        title="intervals.icu"
      />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {conn ? (
            <>
              <View style={styles.card}>
                <View style={styles.cardHead}>
                  <View style={styles.badge}>
                    <Ionicons name="checkmark" size={18} color={colors.green} />
                  </View>
                  <View style={styles.flex}>
                    <Text style={styles.title}>Connected{conn.athleteName ? ` as ${conn.athleteName}` : ''}</Text>
                    <Text style={styles.sub}>
                      Athlete {conn.athleteId} · {count} {count === 1 ? 'activity' : 'activities'} imported
                    </Text>
                  </View>
                </View>
                <View style={styles.status}>
                  {syncing ? <ActivityIndicator color={colors.accent} /> : <Ionicons name={conn.last?.error ? 'alert-circle' : 'sync'} size={16} color={conn.last?.error ? colors.red : colors.textMuted} />}
                  <Text style={[styles.statusText, !syncing && conn.last?.error ? styles.errorText : null]}>
                    {syncing
                      ? syncingLabel
                      : conn.syncedAt
                        ? `Synced ${agoLabel(conn.syncedAt)}${describe(conn.last) && !conn.last?.error ? ` · ${describe(conn.last)}` : ''}`
                        : (describe(conn.last) ?? 'Not synced yet')}
                  </Text>
                </View>
                {!syncing && conn.last?.error && conn.syncedAt ? <Text style={styles.errorText}>{conn.last.error}</Text> : null}
                {longImport ? (
                  <Text style={styles.note}>
                    Your history is coming in, newest first, and shows on the Cardio tab as it arrives. The screen stays on until it's done; if the app is
                    closed half-way, the next sync carries on where it stopped.
                  </Text>
                ) : null}
              </View>

              <PrimaryButton label={syncing ? syncingLabel : 'Sync now'} icon="cloud-download-outline" onPress={doSync} />
              <Text style={styles.hint}>It also syncs by itself whenever you open the app, at most every 15 minutes.</Text>

              {conn.last && conn.last.unavailable > 0 ? (
                <View style={[styles.card, styles.warn]}>
                  <Ionicons name="information-circle" size={20} color={colors.orange} />
                  <Text style={[styles.flex, styles.warnText]}>
                    {conn.last.unavailable} {conn.last.unavailable === 1 ? 'activity' : 'activities'} reached intervals.icu through Strava, and Strava doesn't let
                    intervals.icu pass them on. Connect Garmin to intervals.icu directly (Settings → Connections there) and they come through.
                  </Text>
                </View>
              ) : null}

              <Text style={styles.section}>How far back</Text>
              {fromChips(conn.fromDays, setFromDays)}
              {otherRow(conn.otherCardio, setOtherCardio)}

              <View style={styles.divider} />
              <PrimaryButton label="Disconnect" icon="log-out-outline" variant="danger" onPress={askDisconnect} />
              <Text style={styles.hint}>
                Deleting an imported activity in FreeFit leaves it on intervals.icu and stops it being imported again.
              </Text>
            </>
          ) : (
            <>
              <View style={styles.card}>
                <View style={styles.cardHead}>
                  <View style={styles.badge}>
                    <Ionicons name="pulse" size={20} color={colors.accent} />
                  </View>
                  <Text style={[styles.flex, styles.intro]}>
                    Bring in the runs, rides, cardio and yoga your watch sends to intervals.icu: distance, pace, route, heart rate and zones. They
                    show on the calendar and on the Cardio tab, yoga on the Stretching tab.
                  </Text>
                </View>
              </View>

              <Text style={styles.section}>On intervals.icu</Text>
              <View style={styles.steps}>
                <Text style={styles.step}>1. Open Settings and scroll down to Developer Settings.</Text>
                <Text style={styles.step}>2. Copy your Athlete ID, and generate an API key and copy that.</Text>
                <Text style={styles.step}>3. Paste them below.</Text>
                <Pressable onPress={() => Linking.openURL(SETTINGS_URL)} accessibilityRole="link" style={styles.linkRow} hitSlop={6}>
                  <Text style={styles.link}>Open intervals.icu settings</Text>
                  <Ionicons name="open-outline" size={14} color={colors.accent} />
                </Pressable>
              </View>

              <Text style={styles.section}>Athlete ID</Text>
              <TextInput
                value={athlete}
                onChangeText={setAthlete}
                placeholder="i123456 (optional)"
                placeholderTextColor={colors.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                style={styles.input}
                accessibilityLabel="athlete ID"
              />
              <Text style={styles.section}>API key</Text>
              <TextInput
                value={apiKey}
                onChangeText={setApiKey}
                placeholder="Paste the key"
                placeholderTextColor={colors.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                secureTextEntry
                textContentType="password"
                style={styles.input}
                accessibilityLabel="API key"
                returnKeyType="done"
                onSubmitEditing={doConnect}
              />
              <Text style={styles.hint}>The key is kept in this phone's keychain and only ever sent to intervals.icu.</Text>

              <Text style={styles.section}>How far back</Text>
              {fromChips(fromDays, setFrom)}
              {otherRow(other, setOther)}

              {error ? <Text style={[styles.hint, styles.errorText]}>{error}</Text> : null}
              {busy ? (
                <View style={styles.busy}>
                  <ActivityIndicator color={colors.accent} />
                  <Text style={styles.statusText}>{syncing ? syncingLabel : 'Checking the key…'}</Text>
                </View>
              ) : (
                <PrimaryButton label="Connect" icon="link-outline" onPress={doConnect} />
              )}
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  content: { paddingVertical: spacing.md, gap: spacing.md, paddingBottom: spacing.xl * 2 },
  card: { marginHorizontal: spacing.md, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.card, gap: spacing.sm },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  badge: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.cardHeader, alignItems: 'center', justifyContent: 'center' },
  title: { color: colors.text, fontSize: 17, fontWeight: '700' },
  sub: { color: colors.textMuted, fontSize: 14 },
  intro: { color: colors.text, fontSize: 15, lineHeight: 21 },
  status: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  statusText: { color: colors.textMuted, fontSize: 14, flexShrink: 1 },
  errorText: { color: colors.red, fontSize: 14 },
  warn: { flexDirection: 'row', alignItems: 'flex-start' },
  warnText: { color: colors.text, fontSize: 14, lineHeight: 20 },
  section: { color: colors.textMuted, fontSize: 13, fontWeight: '700', textTransform: 'uppercase', paddingHorizontal: spacing.md, marginBottom: -spacing.xs },
  steps: { marginHorizontal: spacing.md, gap: spacing.xs },
  step: { color: colors.text, fontSize: 15, lineHeight: 21 },
  linkRow: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', marginTop: spacing.xs },
  link: { color: colors.accent, fontSize: 15, fontWeight: '600' },
  input: {
    marginHorizontal: spacing.md,
    paddingHorizontal: spacing.md,
    height: 48,
    borderRadius: radius.md,
    backgroundColor: colors.input,
    color: colors.text,
    fontSize: 17,
  },
  hint: { color: colors.textMuted, fontSize: 13, lineHeight: 18, paddingHorizontal: spacing.md },
  chips: { flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.md },
  chip: { flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: radius.sm, backgroundColor: colors.card },
  chipOn: { backgroundColor: colors.accent },
  chipText: { color: colors.textMuted, fontSize: 15, fontWeight: '600' },
  chipTextOn: { color: colors.text },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginHorizontal: spacing.md, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.card },
  switchText: { flex: 1, gap: 2 },
  label: { color: colors.text, fontSize: 16, fontWeight: '600' },
  note: { color: colors.textMuted, fontSize: 13, lineHeight: 18 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginVertical: spacing.sm, marginHorizontal: spacing.md },
  busy: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm, height: 48 },
});
