import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { CalendarScreen } from '../screens/CalendarScreen';
import { ProgressScreen } from '../screens/ProgressScreen';
import { CategoryFormScreen } from '../screens/CategoryFormScreen';
import { DataScreen } from '../screens/DataScreen';
import { DayScreen } from '../screens/DayScreen';
import { ExerciseFormScreen } from '../screens/ExerciseFormScreen';
import { ExercisePickerScreen } from '../screens/ExercisePickerScreen';
import { HiitBlockFormScreen } from '../screens/HiitBlockFormScreen';
import { HiitExerciseFormScreen } from '../screens/HiitExerciseFormScreen';
import { HiitExercisePickerScreen } from '../screens/HiitExercisePickerScreen';
import { HiitDayScreen } from '../screens/HiitDayScreen';
import { LandingScreen } from '../screens/LandingScreen';
import { OnboardingScreen } from '../screens/OnboardingScreen';
import { AboutScreen } from '../screens/AboutScreen';
import { SchedulesScreen } from '../screens/SchedulesScreen';
import { HiitTemplateEditorScreen } from '../screens/HiitTemplateEditorScreen';
import { HiitTemplatesScreen } from '../screens/HiitTemplatesScreen';
import { StretchDayScreen } from '../screens/StretchDayScreen';
import { StretchFormScreen } from '../screens/StretchFormScreen';
import { StretchItemFormScreen } from '../screens/StretchItemFormScreen';
import { StretchPickerScreen } from '../screens/StretchPickerScreen';
import { StretchTemplateEditorScreen } from '../screens/StretchTemplateEditorScreen';
import { StretchTemplatesScreen } from '../screens/StretchTemplatesScreen';
import { TemplateEditorScreen } from '../screens/TemplateEditorScreen';
import { TemplatesScreen } from '../screens/TemplatesScreen';
import { TimerSettingsScreen } from '../screens/TimerSettingsScreen';
import { RunScreen } from '../screens/RunScreen';
import { RunSummaryScreen } from '../screens/RunSummaryScreen';
import { RunHistoryScreen } from '../screens/RunHistoryScreen';
import { IntervalsScreen } from '../screens/IntervalsScreen';
import { SocialScreen } from '../screens/SocialScreen';
import { hasAnyTemplates } from '../db/repo/plans';
import { isOnboarded } from '../db/repo/settings';
import { colors } from '../theme';
import type { RootStackParamList, TabParamList } from './types';

const Tab = createBottomTabNavigator<TabParamList>();
const Stack = createNativeStackNavigator<RootStackParamList>();

const TAB_ICONS: Record<Exclude<keyof TabParamList, 'Stretches'>, keyof typeof Ionicons.glyphMap> = {
  Workout: 'barbell',
  // A heart with a pulse line: cardio, of which HIIT is one kind.
  Cardio: 'fitness',
};

function Tabs() {
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarStyle: { backgroundColor: colors.bg, borderTopColor: colors.border },
        // Stretches uses a lunge from Material Design Icons, nearer the figure in the logo than
        // anything in Ionicons.
        tabBarIcon: ({ color, size }) =>
          route.name === 'Stretches' ? (
            <MaterialCommunityIcons name="yoga" size={size} color={color} />
          ) : (
            <Ionicons name={TAB_ICONS[route.name]} size={size} color={color} />
          ),
      })}
    >
      <Tab.Screen name="Workout" component={DayScreen} />
      <Tab.Screen name="Stretches" component={StretchDayScreen} />
      <Tab.Screen name="Cardio" component={HiitDayScreen} />
    </Tab.Navigator>
  );
}

export function RootNavigator() {
  // A first run opens on the welcome screen. Anyone who already has plans: an upgrade from a
  // build that seeded them, or a CSV import: goes straight to their day, setup already done.
  const start = isOnboarded() || hasAnyTemplates() ? 'Tabs' : 'Landing';
  return (
    <Stack.Navigator initialRouteName={start} screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
      <Stack.Screen name="Tabs" component={Tabs} />
      <Stack.Screen name="Landing" component={LandingScreen} options={{ animation: 'fade' }} />
      <Stack.Screen name="Onboarding" component={OnboardingScreen} />
      <Stack.Screen name="Templates" component={TemplatesScreen} />
      <Stack.Screen name="Schedules" component={SchedulesScreen} />
      <Stack.Screen name="TemplateEditor" component={TemplateEditorScreen} />
      <Stack.Screen name="StretchTemplates" component={StretchTemplatesScreen} />
      <Stack.Screen name="StretchTemplateEditor" component={StretchTemplateEditorScreen} />
      <Stack.Screen name="HiitTemplates" component={HiitTemplatesScreen} />
      <Stack.Screen name="HiitTemplateEditor" component={HiitTemplateEditorScreen} />
      <Stack.Group screenOptions={{ presentation: 'modal' }}>
        <Stack.Screen name="ExercisePicker" component={ExercisePickerScreen} />
        <Stack.Screen name="ExerciseForm" component={ExerciseFormScreen} />
        <Stack.Screen name="CategoryForm" component={CategoryFormScreen} />
        <Stack.Screen name="StretchPicker" component={StretchPickerScreen} />
        <Stack.Screen name="StretchForm" component={StretchFormScreen} />
        <Stack.Screen name="StretchItemForm" component={StretchItemFormScreen} />
        <Stack.Screen name="HiitExercisePicker" component={HiitExercisePickerScreen} />
        <Stack.Screen name="HiitExerciseForm" component={HiitExerciseFormScreen} />
        <Stack.Screen name="HiitBlockForm" component={HiitBlockFormScreen} />
        <Stack.Screen name="Calendar" component={CalendarScreen} />
        <Stack.Screen name="Progress" component={ProgressScreen} />
        <Stack.Screen name="TimerSettings" component={TimerSettingsScreen} />
        <Stack.Screen name="Data" component={DataScreen} />
        <Stack.Screen name="About" component={AboutScreen} />
        <Stack.Screen name="RunSummary" component={RunSummaryScreen} />
        <Stack.Screen name="RunHistory" component={RunHistoryScreen} />
        <Stack.Screen name="Intervals" component={IntervalsScreen} />
        <Stack.Screen name="Social" component={SocialScreen} />
      </Stack.Group>
      {/* Full screen, and no swipe to dismiss: a run in progress shouldn't vanish by accident. */}
      <Stack.Screen name="Run" component={RunScreen} options={{ presentation: 'fullScreenModal', gestureEnabled: false }} />
    </Stack.Navigator>
  );
}
