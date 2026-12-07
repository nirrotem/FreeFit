import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { IconButton } from '../components/IconButton';
import { PrimaryButton } from '../components/PrimaryButton';
import { ScreenHeader } from '../components/ScreenHeader';
import { useLiveQuery } from '../db/live';
import { exportCounts, exportCsv, hasPlansOrHistory, importCsv, type ExportParts } from '../db/repo/backup';
import { setOnboarded } from '../db/repo/settings';
import { reloadTips } from '../state/tips';
import { todayKey } from '../domain/dates';
import type { RootScreenProps } from '../navigation/types';
import { colors, radius, spacing } from '../theme';

/**
 * Backup as a spreadsheet. One CSV holds the catalogues, routines and history, each row tagged
 * with what it is, so the same file restores a new install and opens in any spreadsheet app.
 */
export function DataScreen({ navigation, route }: RootScreenProps<'Data'>) {
  const [busy, setBusy] = useState(false);
  const counts = useLiveQuery(exportCounts);
  const fromWelcome = route.params?.restore === true;

  const share = async (parts: ExportParts, suffix: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const csv = exportCsv(parts);
      const uri = `${FileSystem.cacheDirectory}freefit-${suffix}-${todayKey()}.csv`;
      await FileSystem.writeAsStringAsync(uri, csv, { encoding: FileSystem.EncodingType.UTF8 });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: 'text/csv', dialogTitle: 'FreeFit export', UTI: 'public.comma-separated-values-text' });
      } else {
        Alert.alert('Saved', `Sharing isn't available here, so the file is at:\n${uri}`);
      }
    } catch (e) {
      Alert.alert("Couldn't export", String(e));
    } finally {
      setBusy(false);
    }
  };

  const restore = async (replace: boolean) => {
    if (busy) return;
    const picked = await DocumentPicker.getDocumentAsync({ type: ['text/csv', 'text/comma-separated-values', 'public.comma-separated-values-text', '*/*'], copyToCacheDirectory: true });
    if (picked.canceled || !picked.assets?.[0]) return;
    setBusy(true);
    try {
      const text = await FileSystem.readAsStringAsync(picked.assets[0].uri, { encoding: FileSystem.EncodingType.UTF8 });
      const summary = importCsv(text, { replace });
      // The file may carry which tips were seen: read them again rather than keep the old copy.
      reloadTips();
      // From the welcome screen, a restored backup is the setup: straight on to the day.
      const done = fromWelcome && summary.templates + summary.routines + summary.days > 0;
      if (done) setOnboarded(true);
      Alert.alert(
        'Imported',
        [
          `${summary.templates} template${summary.templates === 1 ? '' : 's'}`,
          `${summary.routines} routine${summary.routines === 1 ? '' : 's'}`,
          `${summary.days} logged day${summary.days === 1 ? '' : 's'}`,
          `${summary.sets} set${summary.sets === 1 ? '' : 's'}`,
          summary.skipped > 0 ? `\n${summary.skipped} row${summary.skipped === 1 ? '' : 's'} already there, left alone.` : '',
        ]
          .filter(Boolean)
          .join('\n'),
        done ? [{ text: 'Open FreeFit', onPress: () => navigation.reset({ index: 0, routes: [{ name: 'Tabs' }] }) }] : undefined,
      );
    } catch (e) {
      Alert.alert("Couldn't import", `${e}\n\nThe file should be a FreeFit export (a CSV whose first column is "record").`);
    } finally {
      setBusy(false);
    }
  };

  const confirmRestore = () =>
    hasPlansOrHistory()
      ? Alert.alert(
          'Import a backup?',
          'Add to what is here: templates and routines with the same name are replaced by the ones in the file, and days you have already logged stay as they are.\n\nReplace everything: this phone\'s plans and logged days are cleared first, so the file is all there is. Best when moving over from another phone or app.',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Replace everything', style: 'destructive', onPress: () => restore(true) },
            { text: 'Add to what is here', onPress: () => restore(false) },
          ],
        )
      : restore(false);

  return (
    <View style={styles.screen}>
      <ScreenHeader
        modal
        left={<IconButton name="close" size={28} onPress={() => navigation.goBack()} accessibilityLabel="close" />}
        title="Backup"
      />
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.summary}>
          <Ionicons name="document-text-outline" size={20} color={colors.accent} />
          <Text style={styles.summaryText}>
            {counts.templates} template{counts.templates === 1 ? '' : 's'} and routines · {counts.workouts} logged day
            {counts.workouts === 1 ? '' : 's'} · {counts.sets} set{counts.sets === 1 ? '' : 's'}
          </Text>
        </View>

        <Text style={styles.hint}>
          Everything is one CSV: each row starts with what it is (template, set, stretch…), so a spreadsheet can filter it and this app can read it
          straight back on a new phone.
        </Text>

        <PrimaryButton label="Export everything" icon="share-outline" onPress={() => share({ templates: true, history: true }, 'backup')} />
        <PrimaryButton label="Export templates only" icon="list-outline" variant="secondary" onPress={() => share({ templates: true, history: false }, 'templates')} />
        <PrimaryButton label="Export chart data" icon="stats-chart-outline" variant="secondary" onPress={() => share({ templates: false, history: true }, 'history')} />
        <Text style={styles.note}>Chart data is every logged set, stretch and block with its date: the numbers behind the progress graphs.</Text>

        <View style={styles.divider} />
        <PrimaryButton label="Import a CSV" icon="download-outline" variant="secondary" onPress={confirmRestore} />
        <Text style={styles.note}>
          Reads a FreeFit export, from this phone or another one. You can add it to what is here (a day that is already logged is never duplicated) or
          replace everything with it.
        </Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { paddingVertical: spacing.md, gap: spacing.md, paddingBottom: spacing.xl * 2 },
  summary: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginHorizontal: spacing.md, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.card },
  summaryText: { flex: 1, color: colors.text, fontSize: 15 },
  hint: { color: colors.textMuted, fontSize: 14, lineHeight: 20, paddingHorizontal: spacing.md },
  note: { color: colors.textMuted, fontSize: 13, paddingHorizontal: spacing.md, marginTop: -spacing.xs },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginVertical: spacing.sm, marginHorizontal: spacing.md },
});
