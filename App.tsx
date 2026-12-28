import { DarkTheme, NavigationContainer } from '@react-navigation/native';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { migrate } from './src/db';
import { MenuHost } from './src/components/MenuHost';
import { TipHost } from './src/components/TipHost';
import { UpdateHost } from './src/components/UpdateHost';
import { RootNavigator } from './src/navigation/RootNavigator';
import { StyleSheet } from 'react-native';
import { colors } from './src/theme';
// Defines the background location task at load: iOS can relaunch the app just to deliver a fix.
import './src/run/tracker';
import { startStatsSync } from './src/social/api';
import { startIntervalsSync } from './src/intervals/sync';
import { startWatchSync } from './src/watch/sync';

// Schema + seed run synchronously before the first render so every screen can query immediately.
migrate();
startStatsSync();
// Cardio from intervals.icu, if connected: on launch and whenever the app comes back.
startIntervalsSync();
// The link to a Garmin watch: today's workout on it, and the sets ticked there back in here.
startWatchSync();

const theme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    primary: colors.accent,
    background: colors.bg,
    card: colors.bg,
    text: colors.text,
    border: colors.border,
  },
};

export default function App() {
  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <NavigationContainer theme={theme}>
          <StatusBar style="light" />
          <RootNavigator />
          {/* First-run tips: an arrow and a line pointing at whatever is on screen. */}
          <TipHost />
          {/* One sheet for every context menu, above the navigator so it covers whatever is open. */}
          <MenuHost />
          {/* "Update ready" / "New app version" pill, only in a release build. */}
          <UpdateHost />
        </NavigationContainer>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({ root: { flex: 1 } });
