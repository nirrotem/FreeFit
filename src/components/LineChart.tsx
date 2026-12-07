import { useState } from 'react';
import { LayoutChangeEvent, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line, Path } from 'react-native-svg';
import { dayTicks } from '../domain/progressStats';
import { colors, radius, spacing } from '../theme';

export type ChartPoint = { x: number; y: number; label: string };

type Props = {
  points: ChartPoint[];
  /** Formats the y value in the readout; the axis uses `axisFormat` when given. */
  format: (y: number) => string;
  /** Shorter form for the axis, which has little room (defaults to `format`). */
  axisFormat?: (y: number) => string;
  color?: string;
  height?: number;
  /** x values are days (`Date.parse('YYYY-MM-DD')`): mark them along the bottom. */
  days?: boolean;
  /** A ring on every point; off for a dense trace (heart rate), which marks only the picked one. */
  dots?: boolean;
};

const PADDING = { left: 44, right: 12, top: 12, bottom: 22 };
/** Room under the plot for the day labels. */
const DAY_AXIS = 18;
const DAY_LABEL_W = 56;

/**
 * Small line chart: x is time (a number, usually a date), y the measured value. Tapping a point
 * pins its value. Everything is laid out from the measured width so it fits any card.
 */
export function LineChart({ points, format, axisFormat = format, color = colors.accent, height: plotHeight = 180, days = false, dots = true }: Props) {
  const height = plotHeight + (days ? DAY_AXIS : 0);
  const [width, setWidth] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const onLayout = (e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width);

  const plotW = Math.max(0, width - PADDING.left - PADDING.right);
  const plotH = plotHeight - PADDING.top - PADDING.bottom;

  const ys = points.map((p) => p.y);
  const minY = Math.min(...ys, Infinity);
  const maxY = Math.max(...ys, -Infinity);
  // A flat series would divide by zero; give it a band so the line sits in the middle.
  const lo = points.length === 0 ? 0 : minY === maxY ? minY - 1 : minY;
  const hi = points.length === 0 ? 1 : minY === maxY ? maxY + 1 : maxY;

  const xs = points.map((p) => p.x);
  const minX = Math.min(...xs, Infinity);
  const maxX = Math.max(...xs, -Infinity);
  const spanX = maxX === minX ? 1 : maxX - minX;

  const at = (p: ChartPoint) => ({
    x: PADDING.left + (points.length === 1 ? plotW / 2 : ((p.x - minX) / spanX) * plotW),
    y: PADDING.top + (1 - (p.y - lo) / (hi - lo)) * plotH,
  });

  // A single point sits in the middle, so its one mark does too.
  const ticks = days && points.length > 0 ? dayTicks(minX, maxX, Math.max(2, Math.floor(plotW / DAY_LABEL_W))) : [];
  const tickX = (x: number) => PADDING.left + (points.length === 1 ? plotW / 2 : ((x - minX) / spanX) * plotW);

  const path = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${at(p).x.toFixed(1)} ${at(p).y.toFixed(1)}`).join(' ');
  const shown = picked !== null ? points[picked] : points[points.length - 1];

  return (
    <View onLayout={onLayout} style={styles.wrap}>
      {shown ? (
        <View style={styles.readout}>
          <Text style={[styles.readoutValue, { color }]}>{format(shown.y)}</Text>
          <Text style={styles.readoutLabel}>{shown.label}</Text>
        </View>
      ) : null}
      <View style={styles.plot}>
      {width > 0 ? (
        <Svg width={width} height={height}>
          {[hi, (hi + lo) / 2, lo].map((value, i) => {
            const y = PADDING.top + (i / 2) * plotH;
            return <Line key={i} x1={PADDING.left} y1={y} x2={width - PADDING.right} y2={y} stroke={colors.border} strokeWidth={1} />;
          })}
          {points.length > 1 ? <Path d={path} stroke={color} strokeWidth={2.5} fill="none" strokeLinejoin="round" strokeLinecap="round" /> : null}
          {points.map((p, i) => {
            const c = at(p);
            const active = shown === p;
            if (!dots && !active) return null;
            return <Circle key={i} cx={c.x} cy={c.y} r={active ? 5 : 3} fill={active ? color : colors.bg} stroke={color} strokeWidth={2} />;
          })}
          {ticks.map((t) => {
            const x = tickX(t.x);
            const y = PADDING.top + plotH;
            return <Line key={t.x} x1={x} y1={y} x2={x} y2={y + 4} stroke={colors.border} strokeWidth={1} />;
          })}
        </Svg>
      ) : null}
      {/* Axis labels and hit targets sit on top of the drawing rather than inside it. */}
      {width > 0 ? (
        <>
          {[hi, (hi + lo) / 2, lo].map((value, i) => (
            <Text key={i} style={[styles.axis, { top: PADDING.top + (i / 2) * plotH - 7 }]} numberOfLines={1}>
              {axisFormat(value)}
            </Text>
          ))}
          {ticks.map((t) => {
            // Centred on its mark, but never hanging off either end of the card.
            const left = Math.min(Math.max(tickX(t.x) - DAY_LABEL_W / 2, 0), width - DAY_LABEL_W);
            return (
              <Text key={t.x} style={[styles.day, { left, top: PADDING.top + plotH + 6 }]} numberOfLines={1}>
                {t.label}
              </Text>
            );
          })}
          <View style={[styles.hits, { height }]} pointerEvents="box-none">
            {points.map((p, i) => {
              const c = at(p);
              return (
                <Pressable
                  key={i}
                  onPress={() => setPicked(i === picked ? null : i)}
                  hitSlop={8}
                  accessibilityLabel={`${p.label}: ${format(p.y)}`}
                  style={[styles.hit, { left: c.x - 14, top: c.y - 14 }]}
                />
              );
            })}
          </View>
        </>
      ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { backgroundColor: colors.card, borderRadius: radius.md, paddingBottom: spacing.xs },
  plot: { position: 'relative' },
  readout: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm, paddingHorizontal: spacing.md, paddingTop: spacing.md },
  readoutValue: { fontSize: 22, fontWeight: '700', fontVariant: ['tabular-nums'] },
  readoutLabel: { color: colors.textMuted, fontSize: 14 },
  axis: { position: 'absolute', left: 0, width: 40, textAlign: 'right', color: colors.textMuted, fontSize: 11, fontVariant: ['tabular-nums'] },
  day: { position: 'absolute', width: DAY_LABEL_W, textAlign: 'center', color: colors.textMuted, fontSize: 11 },
  hits: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  hit: { position: 'absolute', width: 28, height: 28 },
});
