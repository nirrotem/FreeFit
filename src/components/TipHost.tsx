import { Ionicons } from '@expo/vector-icons';
import { ReactNode, useEffect, useId, useRef, useState } from 'react';
import { Animated, Easing, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { FullWindowOverlay } from 'react-native-screens';
import { isOnScreen, nextTip, placeTip, tipText, type Rect, type TipId } from '../domain/tips';
import { chooseTips, currentTargets, skipTips, tipDone, useTips, WINDOW_SCOPE } from '../state/tips';
import { colors, radius, spacing } from '../theme';
import { useMenu } from './menu';
import { TipScopeContext } from './TipTarget';

/** How often the controls are re-measured: a scrolled list moves them. */
const POLL_MS = 350;
/** A screen gets this long to settle (a push, a tab change) before a tip points at anything on it. */
const SETTLE_MS = 700;
const BUBBLE_WIDTH = 300;

type Measure = (view: View) => Promise<Rect | null>;
type Area = { width: number; height: number; edges: { top: number; bottom: number } };

/** Ask a view where it is, giving up on one that has just unmounted and will never answer. */
function measuring(ask: (view: View, done: (rect: Rect) => void) => void): Measure {
  return (view) =>
    new Promise((resolve) => {
      const timeout = setTimeout(() => resolve(null), 250);
      try {
        ask(view, (rect) => {
          clearTimeout(timeout);
          resolve(rect);
        });
      } catch {
        clearTimeout(timeout);
        resolve(null);
      }
    });
}

const inWindow = measuring((view, done) => view.measureInWindow((x, y, width, height) => done({ x, y, width, height })));

const near = (a: Rect, b: Rect) => Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1;

/**
 * First-run tips for every screen that shares the window: one at a time, a pulsing ring around
 * the control, a bouncing arrow and a line saying what it does (see `domain/tips` for the order).
 * Drawn in a FullWindowOverlay on iOS; everywhere but the bubble lets touches straight through,
 * so the control itself still works and using it counts as having seen the tip.
 */
export function TipHost() {
  const { width, height } = useWindowDimensions();
  return (
    <TipLayer
      scope={WINDOW_SCOPE}
      measure={inWindow}
      area={{ width, height, edges: { top: 44, bottom: 84 } }}
      // Only mounted while a tip is up: an empty full-window overlay could sit over every touch.
      wrap={(tip) => (Platform.OS === 'ios' ? <FullWindowOverlay>{tip}</FullWindowOverlay> : tip)}
    />
  );
}

/**
 * Tips on a modal screen. A sheet is laid out apart from the window (iOS slides it in natively,
 * so window measurements inside it come out at the wrong height), so it measures its controls
 * against itself and draws them over itself.
 */
export function TipScope({ children }: { children: ReactNode }) {
  const scope = `modal-${useId()}`;
  // Controls are measured against the screen's own root: it has to be an ancestor of them, and
  // the overlay drawing the tip covers exactly the same area.
  const root = useRef<View>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const inRoot = useRef(
    measuring((view, done) => {
      if (!root.current) throw new Error('no root');
      view.measureLayout(root.current, (x, y, width, height) => done({ x, y, width, height }));
    }),
  ).current;
  return (
    <TipScopeContext.Provider value={scope}>
      <View ref={root} collapsable={false} style={styles.scope}>
        {children}
        <View
          style={StyleSheet.absoluteFill}
          pointerEvents="box-none"
          onLayout={(e) => setSize({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
        >
          {size.height > 0 ? <TipLayer scope={scope} measure={inRoot} area={{ ...size, edges: { top: 0, bottom: 0 } }} /> : null}
        </View>
      </View>
    </TipScopeContext.Provider>
  );
}

function TipLayer({ scope, measure, area, wrap = (tip) => tip }: { scope: string; measure: Measure; area: Area; wrap?: (tip: ReactNode) => ReactNode }) {
  const { seen, off, asked } = useTips();
  const menu = useMenu();
  const [shown, setShown] = useState<{ id: TipId; rect: Rect } | null>(null);
  const candidate = useRef<{ id: TipId; since: number } | null>(null);
  const { width, height, edges } = area;

  useEffect(() => {
    if (off) {
      setShown(null);
      return;
    }
    let alive = true;
    const poll = async () => {
      const onScreen = new Map<TipId, Rect>();
      for (const [id, view] of currentTargets(scope)) {
        if (seen.has(id)) continue;
        const rect = await measure(view);
        if (rect && isOnScreen(rect, { width, height }, edges)) onScreen.set(id, rect);
      }
      if (!alive) return;
      const id = nextTip(seen, new Set(onScreen.keys()));
      if (!id) {
        candidate.current = null;
        setShown(null);
        return;
      }
      const now = Date.now();
      if (candidate.current?.id !== id) candidate.current = { id, since: now };
      if (now - candidate.current.since < SETTLE_MS) {
        setShown((prev) => (prev?.id === id ? prev : null));
        return;
      }
      const rect = onScreen.get(id)!;
      setShown((prev) => (prev && prev.id === id && near(prev.rect, rect) ? prev : { id, rect }));
    };
    void poll();
    const timer = setInterval(() => void poll(), POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
    // `edges` is rebuilt every render; its two numbers are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seen, off, scope, measure, width, height, edges.top, edges.bottom]);

  if (!shown || menu) return null;

  // Before the very first tip: ask whether they want the tour at all. Only over the main window;
  // a sheet's tips wait for the answer.
  if (!asked) {
    if (scope !== WINDOW_SCOPE) return null;
    const bubbleWidth = Math.min(BUBBLE_WIDTH + 40, width - 32);
    return wrap(
      <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
        <FadeIn key="ask" style={[styles.bubble, { left: (width - bubbleWidth) / 2, width: bubbleWidth, bottom: edges.bottom + spacing.lg }]}>
          <Text style={styles.title}>Want a quick tour?</Text>
          <Text style={styles.text}>A few tips will point out what the buttons do, one at a time. Changed your mind later? Show tips again is in the ⋯ menu of your templates.</Text>
          <View style={styles.actions}>
            <Pressable onPress={() => chooseTips(false)} hitSlop={10} accessibilityRole="button">
              <Text style={styles.skip}>No thanks</Text>
            </Pressable>
            <Pressable onPress={() => chooseTips(true)} hitSlop={10} accessibilityRole="button" style={({ pressed }) => [styles.gotIt, pressed && styles.pressed]}>
              <Text style={styles.gotItText}>Show me</Text>
            </Pressable>
          </View>
        </FadeIn>
      </View>,
    );
  }

  const { id, rect } = shown;
  const place = placeTip(rect, { width, height }, BUBBLE_WIDTH);
  return wrap(
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <Ring rect={rect} />
      <Arrow up={place.below} left={place.arrowLeft} top={place.arrowTop} />
      <FadeIn
        key={id}
        style={[
          styles.bubble,
          { left: place.bubbleLeft, width: place.bubbleWidth },
          place.below ? { top: place.bubbleTop } : { bottom: place.bubbleBottom },
        ]}
      >
        <Text style={styles.text}>{tipText(id)}</Text>
        <View style={styles.actions}>
          <Pressable onPress={skipTips} hitSlop={10} accessibilityRole="button">
            <Text style={styles.skip}>Skip tips</Text>
          </Pressable>
          <Pressable onPress={() => tipDone(id)} hitSlop={10} accessibilityRole="button" style={({ pressed }) => [styles.gotIt, pressed && styles.pressed]}>
            <Text style={styles.gotItText}>Got it</Text>
          </Pressable>
        </View>
      </FadeIn>
    </View>,
  );
}

function FadeIn({ style, children }: { style: object; children: ReactNode }) {
  const opacity = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(opacity, { toValue: 1, duration: 220, useNativeDriver: true }).start();
  }, [opacity]);
  return <Animated.View style={[style, { opacity }]}>{children}</Animated.View>;
}

/** Bobs towards the control it points at. */
function Arrow({ up, left, top }: { up: boolean; left: number; top: number }) {
  const bob = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(bob, { toValue: 1, duration: 520, easing: Easing.out(Easing.quad), useNativeDriver: true }),
        Animated.timing(bob, { toValue: 0, duration: 520, easing: Easing.in(Easing.quad), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [bob]);
  const translateY = bob.interpolate({ inputRange: [0, 1], outputRange: [0, up ? -8 : 8] });
  return (
    <Animated.View pointerEvents="none" style={[styles.arrow, { left, top, transform: [{ translateY }] }]}>
      <Ionicons name={up ? 'arrow-up' : 'arrow-down'} size={24} color={colors.accent} />
    </Animated.View>
  );
}

/** A soft pulsing outline, so it is clear exactly which control is meant. */
function Ring({ rect }: { rect: Rect }) {
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 700, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 700, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);
  const opacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.35, 1] });
  const pad = 4;
  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.ring, { left: rect.x - pad, top: rect.y - pad, width: rect.width + pad * 2, height: rect.height + pad * 2, opacity }]}
    />
  );
}

const styles = StyleSheet.create({
  scope: { flex: 1 },
  ring: { position: 'absolute', borderWidth: 2, borderColor: colors.accent, borderRadius: radius.md },
  // A dark disc under the arrow, so it reads cleanly over whatever control sits beneath it.
  arrow: {
    position: 'absolute',
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bubble: {
    position: 'absolute',
    backgroundColor: colors.card,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.accent,
    padding: spacing.md,
    gap: spacing.sm,
    shadowColor: '#000',
    shadowOpacity: 0.5,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 12,
  },
  title: { color: colors.text, fontSize: 17, fontWeight: '700' },
  text: { color: colors.text, fontSize: 15, lineHeight: 21 },
  actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  skip: { color: colors.textMuted, fontSize: 14 },
  gotIt: { backgroundColor: colors.accent, borderRadius: radius.sm, paddingHorizontal: spacing.md, paddingVertical: 6 },
  gotItText: { color: colors.text, fontSize: 15, fontWeight: '700' },
  pressed: { opacity: 0.7 },
});
