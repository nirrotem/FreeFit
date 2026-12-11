import { Ionicons } from '@expo/vector-icons';
import { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { DRAG_HOLD_MS } from './DraggableCards';
import type { Category } from '../domain/categories';
import { colors, FADED_OPACITY, radius, spacing } from '../theme';
import { ExerciseArt } from './ExerciseArt';
import { CategoryDot } from './CategoryDot';
import { musclesFor } from '../domain/muscles';
import type { TipId } from '../domain/tips';
import { TipTarget } from './TipTarget';

type Props = {
  title: string;
  category: Category;
  /** Suggested-but-not-locked-in look. */
  faded?: boolean;
  /** Shows a filled tick in the header when every set is done. */
  allDone?: boolean;
  onMenu?: () => void;
  /** Press-and-hold on the header (e.g. to start rearranging). */
  onLongPress?: () => void;
  /** Small pill after the title, e.g. the progression outcome. */
  badge?: string | null;
  /** A line under the title ("Replaces Overhead Press"). */
  note?: string | null;
  /** 'test': the exercise is done as a one-off test today (1RM, max reps). */
  badgeTone?: 'up' | 'down' | 'muted' | 'test';
  /** No side margins: for cards drawn inside a `SupersetGroup` bracket. */
  flush?: boolean;
  /** First-run tips for the first card of a list: its ⋯ menu, and holding it to drag. */
  tips?: { menu?: TipId; hold?: TipId };
  children: ReactNode;
};

const TONE = {
  up: { color: colors.green, icon: 'trending-up' as const },
  down: { color: colors.orange, icon: 'trending-down' as const },
  muted: { color: colors.textMuted, icon: 'remove' as const },
  test: { color: colors.orange, icon: 'trophy-outline' as const },
};

export function ExerciseCard({ title, category, faded, allDone, onMenu, onLongPress, badge, badgeTone = 'up', note, flush, tips, children }: Props) {
  return (
    <View style={[styles.card, flush && styles.flush, faded && { opacity: FADED_OPACITY }]}>
      <TipTarget id={tips?.hold ?? 'hold'} enabled={!!tips?.hold}>
        <Pressable onLongPress={onLongPress} delayLongPress={DRAG_HOLD_MS} disabled={!onLongPress} style={({ pressed }) => [styles.header, pressed && onLongPress && styles.headerPressed]}>
          <CategoryDot category={category} />
          {/* What the movement is and what it works, without having to read the name. */}
          <ExerciseArt name={title} worked={musclesFor(title, category)} size={44} />
          <View style={styles.titleBox}>
            <Text style={styles.title} numberOfLines={2}>
              {title}
            </Text>
            {note ? (
              <Text style={styles.note} numberOfLines={1}>
                {note}
              </Text>
            ) : null}
          </View>
          {badge ? (
            <View style={styles.badge}>
              <Ionicons name={TONE[badgeTone].icon} size={12} color={TONE[badgeTone].color} />
              <Text style={[styles.badgeText, { color: TONE[badgeTone].color }]}>{badge}</Text>
            </View>
          ) : null}
          {allDone ? <Ionicons name="checkmark-circle" size={24} color={colors.accent} /> : null}
          {onMenu ? (
            <TipTarget id={tips?.menu ?? 'cardMenu'} enabled={!!tips?.menu}>
              <Pressable onPress={onMenu} hitSlop={10} accessibilityLabel={`${title} options`}>
                <Ionicons name="ellipsis-horizontal-circle-outline" size={24} color={colors.textMuted} />
              </Pressable>
            </TipTarget>
          ) : null}
        </Pressable>
      </TipTarget>
      <View>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.md,
    marginHorizontal: spacing.md,
    overflow: 'hidden',
  },
  flush: { marginHorizontal: 0 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.cardHeader,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
  },
  headerPressed: { backgroundColor: colors.border },
  titleBox: { flex: 1, gap: 2 },
  title: { color: colors.text, fontSize: 18, fontWeight: '600' },
  note: { color: colors.green, fontSize: 13, fontWeight: '600' },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.sm, backgroundColor: colors.bg },
  badgeText: { color: colors.green, fontSize: 12, fontWeight: '700' },
});
