import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { useEffect, useRef } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HeroSlideshow, preloadHeroes } from '../components/onboarding/HeroSlideshow';
import { colors, radius, spacing } from '../theme';

/** Four CC0 photographs; see `assets/onboarding/README.md` for where they came from. */
const HEROES = [
  require('../../assets/onboarding/hero-1.jpg'),
  require('../../assets/onboarding/hero-2.jpg'),
  require('../../assets/onboarding/hero-3.jpg'),
  require('../../assets/onboarding/hero-4.jpg'),
];

const PROMISES = ['No ads, ever', 'No subscription', 'No login, no data stealing'];

export function LandingScreen() {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const rise = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    preloadHeroes(HEROES);
    Animated.timing(rise, { toValue: 1, duration: 900, delay: 180, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [rise]);

  const enter = {
    opacity: rise,
    transform: [{ translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [26, 0] }) }],
  };

  return (
    <View style={styles.screen}>
      <HeroSlideshow sources={HEROES} />

      <Animated.View style={[styles.content, { paddingBottom: insets.bottom + spacing.xl }, enter]}>
        <Text style={styles.wordmark} accessibilityRole="header">
          FreeFit
        </Text>
        <Text style={styles.tagline}>
          The only gym app with premium features <Text style={styles.strong}>completely free</Text> and{' '}
          <Text style={styles.strong}>no ads</Text>, with no catch!!
        </Text>

        <View style={styles.promises}>
          {PROMISES.map((p) => (
            <View key={p} style={styles.promise}>
              <Ionicons name="checkmark-circle" size={16} color={colors.green} />
              <Text style={styles.promiseText}>{p}</Text>
            </View>
          ))}
        </View>

        <Pressable
          onPress={() => navigation.navigate('Onboarding')}
          accessibilityRole="button"
          style={({ pressed }) => [styles.begin, pressed && styles.pressed]}
        >
          <Text style={styles.beginText}>Begin</Text>
          <Ionicons name="arrow-forward" size={20} color={colors.text} />
        </Pressable>

        {/* Coming from another phone (or another copy of FreeFit): bring the backup in instead of setting up. */}
        <Pressable
          onPress={() => navigation.navigate('Data', { restore: true })}
          accessibilityRole="button"
          hitSlop={8}
          style={({ pressed }) => [styles.restore, pressed && styles.pressed]}
        >
          <Ionicons name="download-outline" size={18} color="rgba(255,255,255,0.78)" />
          <Text style={styles.restoreText}>I have a backup</Text>
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg, justifyContent: 'flex-end' },
  content: { paddingHorizontal: spacing.lg + spacing.xs, gap: spacing.lg },
  wordmark: { color: colors.text, fontSize: 56, fontWeight: '800', letterSpacing: -1.5 },
  tagline: { color: 'rgba(255,255,255,0.78)', fontSize: 18, lineHeight: 26, fontWeight: '500' },
  strong: { color: colors.text, fontWeight: '800' },
  promises: { gap: spacing.sm, paddingTop: spacing.xs },
  promise: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  promiseText: { color: 'rgba(255,255,255,0.72)', fontSize: 15, fontWeight: '500' },
  begin: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    height: 56,
    borderRadius: radius.lg,
    backgroundColor: colors.accent,
    marginTop: spacing.xs,
  },
  beginText: { color: colors.text, fontSize: 19, fontWeight: '700' },
  restore: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, marginTop: -spacing.sm },
  restoreText: { color: 'rgba(255,255,255,0.78)', fontSize: 16, fontWeight: '600' },
  pressed: { opacity: 0.8 },
});
