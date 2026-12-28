import React, { useEffect, useRef } from 'react';
import {
  ActivityIndicator,
  Animated,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export const colors = {
  bg: '#F4F5F7',
  card: '#FFFFFF',
  surfaceSubtle: '#F8FAFC',
  text: '#111827',
  sub: '#4B5563',
  muted: '#6B7280',
  primary: '#EA6A0A',
  primaryPressed: '#D15B05',
  primarySoft: '#FFF3E8',
  primaryBorder: '#FCD6B5',
  primaryDisabled: '#F3C9A8',
  danger: '#B42318',
  dangerBg: '#FEF3F2',
  dangerBorder: '#FECDCA',
  dangerDot: '#DC2626',
  warn: '#854D0E',
  warnBg: '#FEF9E7',
  warnBorder: '#FDE68A',
  warnDot: '#D97706',
  ok: '#136535',
  okBg: '#ECFDF3',
  okBorder: '#ABEFC6',
  okDot: '#16A34A',
  info: '#1E40AF',
  infoBg: '#EFF6FF',
  infoBorder: '#BFDBFE',
  infoDot: '#2563EB',
  border: '#E5E7EB',
  divider: '#F1F5F9',
};

export type BadgeTone = 'ok' | 'warn' | 'block' | 'info' | 'brand' | 'neutral';

const BADGE_PALETTE: Record<BadgeTone, { bg: string; fg: string; border: string }> = {
  ok: { bg: colors.okBg, fg: colors.ok, border: colors.okBorder },
  warn: { bg: colors.warnBg, fg: colors.warn, border: colors.warnBorder },
  block: { bg: colors.dangerBg, fg: colors.danger, border: colors.dangerBorder },
  info: { bg: colors.infoBg, fg: colors.info, border: colors.infoBorder },
  brand: { bg: colors.primarySoft, fg: colors.primary, border: colors.primaryBorder },
  neutral: { bg: '#F3F4F6', fg: colors.sub, border: colors.border },
};

export function ScreenScroll({ children }: { children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      contentContainerStyle={{
        padding: 16,
        paddingBottom: Math.max(insets.bottom, 12) + 20,
      }}
    >
      {children}
    </ScrollView>
  );
}

export function Card({
  children,
  style,
  tone = 'default',
}: {
  children: React.ReactNode;
  style?: ViewStyle;
  tone?: 'default' | 'warn' | 'ok' | 'danger';
}) {
  const borderColor =
    tone === 'warn'
      ? colors.warnBorder
      : tone === 'ok'
        ? colors.okBorder
        : tone === 'danger'
          ? colors.dangerBorder
          : colors.border;
  return <View style={[styles.card, { borderColor }, style]}>{children}</View>;
}

export function Title({ children, center }: { children: React.ReactNode; center?: boolean }) {
  return <Text style={[styles.title, center && { textAlign: 'center' }]}>{children}</Text>;
}

export function SectionHeader({
  title,
  right,
}: {
  title: string;
  right?: React.ReactNode;
}) {
  return (
    <View style={styles.sectionHeader}>
      <Text style={[styles.title, { marginBottom: 0, flexShrink: 1 }]}>{title}</Text>
      {right ? <View style={{ marginLeft: 8 }}>{right}</View> : null}
    </View>
  );
}

export function Body({
  children,
  sub,
  muted,
  center,
  style,
}: {
  children: React.ReactNode;
  sub?: boolean;
  muted?: boolean;
  center?: boolean;
  style?: ViewStyle;
}) {
  return (
    <Text
      style={[
        styles.body,
        sub && { color: colors.sub },
        muted && { color: colors.muted, fontSize: 13, lineHeight: 19 },
        center && { textAlign: 'center' },
        style,
      ]}
    >
      {children}
    </Text>
  );
}

export function StatusBadge({ label, tone = 'neutral' }: { label: string; tone?: BadgeTone }) {
  const p = BADGE_PALETTE[tone];
  return (
    <View style={[styles.badge, { backgroundColor: p.bg, borderColor: p.border }]}>
      <Text style={[styles.badgeText, { color: p.fg }]}>{label}</Text>
    </View>
  );
}

export function Button({
  label,
  onPress,
  disabled,
  kind = 'primary',
  loading,
  style,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  kind?: 'primary' | 'secondary' | 'danger' | 'ghost';
  loading?: boolean;
  style?: ViewStyle;
}) {
  const isDisabled = !!disabled || !!loading;
  const baseBg =
    kind === 'primary'
      ? isDisabled
        ? colors.primaryDisabled
        : colors.primary
      : kind === 'danger'
        ? colors.card
        : kind === 'ghost'
          ? 'transparent'
          : colors.card;
  const pressedBg =
    kind === 'primary'
      ? colors.primaryPressed
      : kind === 'danger'
        ? colors.dangerBg
        : kind === 'ghost'
          ? '#F3F4F6'
          : colors.surfaceSubtle;
  const fg =
    kind === 'primary'
      ? '#FFFFFF'
      : kind === 'danger'
        ? colors.danger
        : kind === 'ghost'
          ? colors.sub
          : colors.text;
  const borderStyle =
    kind === 'secondary'
      ? { borderWidth: 1, borderColor: colors.border }
      : kind === 'danger'
        ? { borderWidth: 1, borderColor: colors.dangerBorder }
        : undefined;
  const primaryShadow = kind === 'primary' && !isDisabled ? styles.primaryShadow : undefined;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: isDisabled, busy: !!loading }}
      disabled={isDisabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: pressed && !isDisabled ? pressedBg : baseBg },
        borderStyle,
        primaryShadow,
        isDisabled && kind !== 'primary' && { opacity: 0.55 },
        style,
      ]}
    >
      {loading ? <ActivityIndicator color={fg} /> : <Text style={[styles.buttonText, { color: fg }]}>{label}</Text>}
    </Pressable>
  );
}

export function Notice({
  level,
  children,
}: {
  level: 'ok' | 'warn' | 'block' | 'info';
  children: React.ReactNode;
}) {
  const map = {
    ok: { bg: colors.okBg, border: colors.okBorder, accent: colors.okDot, fg: colors.ok, glyph: '✓' },
    warn: { bg: colors.warnBg, border: colors.warnBorder, accent: colors.warnDot, fg: colors.warn, glyph: '!' },
    block: {
      bg: colors.dangerBg,
      border: colors.dangerBorder,
      accent: colors.dangerDot,
      fg: colors.danger,
      glyph: '×',
    },
    info: { bg: colors.infoBg, border: colors.infoBorder, accent: colors.infoDot, fg: colors.info, glyph: 'i' },
  } as const;
  const c = map[level];
  return (
    <View style={[styles.notice, { backgroundColor: c.bg, borderColor: c.border, borderLeftColor: c.accent }]}>
      <View style={[styles.noticeIcon, { backgroundColor: c.accent }]}>
        <Text style={styles.noticeIconText}>{c.glyph}</Text>
      </View>
      <Text style={[styles.noticeText, { color: c.fg }]}>{children}</Text>
    </View>
  );
}

export function CheckRow({
  checked,
  label,
  onToggle,
  last,
}: {
  checked: boolean;
  label: string;
  onToggle: () => void;
  last?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      onPress={onToggle}
      style={({ pressed }) => [
        styles.checkRow,
        checked && styles.checkRowChecked,
        pressed && { opacity: 0.78 },
        !last && styles.checkRowSpacing,
      ]}
    >
      <View style={[styles.checkBox, checked && styles.checkBoxChecked]}>
        {checked ? <Text style={styles.checkMark}>✓</Text> : null}
      </View>
      <Text style={[styles.checkLabel, checked && { color: colors.text, fontWeight: '500' }]}>{label}</Text>
    </Pressable>
  );
}

export function KV({
  k,
  v,
  mono,
  divider,
}: {
  k: string;
  v: string;
  mono?: boolean;
  divider?: boolean;
}) {
  return (
    <View style={[styles.kv, divider && styles.kvDivider]}>
      <Text style={styles.k}>{k}</Text>
      <Text
        style={[
          styles.v,
          mono && {
            fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }),
            fontSize: 13,
            fontVariant: ['tabular-nums'],
          },
        ]}
        selectable={mono}
      >
        {v}
      </Text>
    </View>
  );
}

export function SignalBars({
  rssi,
  labels,
}: {
  rssi: number | null;
  labels?: { strong: string; good: string; fair: string; weak: string };
}) {
  if (rssi == null) return null;
  const level = rssi >= -65 ? 4 : rssi >= -78 ? 3 : rssi >= -88 ? 2 : 1;
  const activeColor = level >= 3 ? colors.okDot : level === 2 ? colors.warnDot : colors.dangerDot;
  const quality = labels
    ? level === 4
      ? labels.strong
      : level === 3
        ? labels.good
        : level === 2
          ? labels.fair
          : labels.weak
    : undefined;
  const heights = [5, 8, 11, 14];
  return (
    <View
      style={styles.signalWrap}
      accessible
      accessibilityLabel={quality ? `${quality}, ${rssi} dBm` : `${rssi} dBm`}
    >
      <View style={styles.signalBars}>
        {heights.map((h, idx) => (
          <View
            key={h}
            style={{
              width: 3,
              height: h,
              borderRadius: 1.5,
              backgroundColor: idx < level ? activeColor : colors.border,
              marginLeft: idx === 0 ? 0 : 2,
            }}
          />
        ))}
      </View>
      <Text style={styles.signalText}>{rssi} dBm</Text>
    </View>
  );
}

export function BatteryPill({ percent, unknownLabel }: { percent: number | null; unknownLabel: string }) {
  const valid = percent != null && Number.isFinite(percent);
  if (!valid) {
    return (
      <Text
        style={styles.batteryUnknownText}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.75}
      >
        {unknownLabel}
      </Text>
    );
  }
  const clamped = Math.max(0, Math.min(100, percent));
  const tint = clamped <= 20 ? colors.dangerDot : clamped <= 40 ? colors.warnDot : colors.okDot;
  return (
    <View style={styles.batteryWrap}>
      <View style={[styles.batteryBody, { borderColor: tint }]}>
        <View
          style={{
            width: `${Math.max(8, clamped)}%`,
            height: '100%',
            borderRadius: 1.5,
            backgroundColor: tint,
          }}
        />
      </View>
      <View style={[styles.batteryCap, { backgroundColor: tint }]} />
      <Text
        style={[styles.batteryText, { color: tint }]}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.8}
      >
        {clamped}%
      </Text>
    </View>
  );
}

export function PulseDot({ color = colors.primary, size = 8 }: { color?: string; size?: number }) {
  const anim = useRef(new Animated.Value(0.35)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(anim, { toValue: 1, duration: 700, useNativeDriver: true }),
        Animated.timing(anim, { toValue: 0.35, duration: 700, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [anim]);

  return (
    <Animated.View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: color,
        opacity: anim,
      }}
    />
  );
}

export function HeroIcon({ tone }: { tone: 'ok' | 'warn' | 'block' | 'info' | 'loading' }) {
  if (tone === 'loading') {
    return (
      <View style={[styles.heroCircle, { backgroundColor: colors.primarySoft, borderColor: colors.primaryBorder }]}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }
  const map = {
    ok: { bg: colors.okBg, border: colors.okBorder, fg: colors.okDot, glyph: '✓' },
    warn: { bg: colors.warnBg, border: colors.warnBorder, fg: colors.warnDot, glyph: '!' },
    block: { bg: colors.dangerBg, border: colors.dangerBorder, fg: colors.dangerDot, glyph: '×' },
    info: { bg: colors.infoBg, border: colors.infoBorder, fg: colors.infoDot, glyph: 'i' },
  } as const;
  const c = map[tone];
  return (
    <View style={[styles.heroCircle, { backgroundColor: c.bg, borderColor: c.border }]}>
      <Text style={[styles.heroGlyph, { color: c.fg }]}>{c.glyph}</Text>
    </View>
  );
}

export function StepIndicator({
  steps,
  currentIndex,
}: {
  steps: readonly string[];
  currentIndex: number;
}) {
  return (
    <View style={styles.stepper}>
      {steps.map((label, idx) => {
        const done = idx < currentIndex;
        const active = idx === currentIndex;
        return (
          <React.Fragment key={label}>
            <View style={styles.stepItem}>
              <View
                style={[
                  styles.stepDot,
                  done && { backgroundColor: colors.okDot, borderColor: colors.okDot },
                  active && { backgroundColor: colors.primary, borderColor: colors.primary },
                ]}
              >
                {done ? (
                  <Text style={styles.stepCheck}>✓</Text>
                ) : (
                  <Text style={[styles.stepNum, active && { color: '#FFFFFF' }]}>{idx + 1}</Text>
                )}
              </View>
              <Text
                numberOfLines={1}
                style={[
                  styles.stepLabel,
                  active && { color: colors.text, fontWeight: '600' },
                  done && { color: colors.ok },
                ]}
              >
                {label}
              </Text>
            </View>
            {idx < steps.length - 1 ? (
              <View style={[styles.stepLine, done && { backgroundColor: colors.okDot }]} />
            ) : null}
          </React.Fragment>
        );
      })}
    </View>
  );
}

export const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.card,
    borderRadius: 16,
    padding: 16,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: colors.border,
    ...Platform.select({
      ios: {
        shadowColor: '#0F172A',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.05,
        shadowRadius: 6,
      },
      android: {
        elevation: 1,
      },
    }),
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  title: { fontSize: 17, fontWeight: '700', color: colors.text, marginBottom: 8, letterSpacing: -0.2 },
  body: { fontSize: 14, lineHeight: 21, color: colors.text },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  badgeText: { fontSize: 11, fontWeight: '600', letterSpacing: 0.1 },
  button: {
    minHeight: 50,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    marginTop: 10,
  },
  primaryShadow: {
    ...Platform.select({
      ios: {
        shadowColor: colors.primary,
        shadowOffset: { width: 0, height: 3 },
        shadowOpacity: 0.24,
        shadowRadius: 6,
      },
      android: {
        elevation: 2,
      },
    }),
  },
  buttonText: { fontSize: 15, fontWeight: '600', letterSpacing: -0.1 },
  notice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginTop: 10,
    borderWidth: 1,
    borderLeftWidth: 3,
  },
  noticeIcon: {
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 9,
    marginTop: 1,
  },
  noticeIconText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800', lineHeight: 13 },
  noticeText: { flex: 1, fontSize: 13.5, lineHeight: 19.5 },
  checkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
  },
  checkRowChecked: {
    backgroundColor: colors.primarySoft,
    borderColor: colors.primaryBorder,
  },
  checkRowSpacing: {
    marginBottom: 8,
  },
  checkBox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: '#9CA3AF',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  checkBoxChecked: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  checkMark: { color: '#FFFFFF', fontSize: 13, fontWeight: '800', lineHeight: 15 },
  checkLabel: { flex: 1, fontSize: 14, lineHeight: 20, color: colors.sub },
  kv: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
  },
  kvDivider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.divider,
  },
  k: { color: colors.muted, fontSize: 13.5, marginRight: 12 },
  v: { color: colors.text, fontSize: 13.5, fontWeight: '600', flexShrink: 1, textAlign: 'right' },
  signalWrap: { alignItems: 'flex-end' },
  signalBars: { flexDirection: 'row', alignItems: 'flex-end', height: 14, marginBottom: 2 },
  signalText: { fontSize: 11, color: colors.muted, fontVariant: ['tabular-nums'] },
  batteryWrap: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', maxWidth: '100%' },
  batteryBody: {
    width: 24,
    height: 13,
    borderRadius: 3,
    borderWidth: 1.5,
    padding: 1.5,
    justifyContent: 'center',
    flexShrink: 0,
  },
  batteryCap: {
    width: 2.5,
    height: 6,
    borderTopRightRadius: 1.5,
    borderBottomRightRadius: 1.5,
    marginLeft: 1,
    marginRight: 4,
    flexShrink: 0,
  },
  batteryText: { fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'], flexShrink: 1 },
  batteryUnknownText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.muted,
    textAlign: 'center',
    maxWidth: '100%',
  },
  heroCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    marginBottom: 14,
  },
  heroGlyph: { fontSize: 30, fontWeight: '800', lineHeight: 34 },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 12,
  },
  stepItem: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
  },
  stepDot: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 5,
  },
  stepNum: { fontSize: 10.5, fontWeight: '700', color: colors.muted, fontVariant: ['tabular-nums'] },
  stepCheck: { fontSize: 11, fontWeight: '800', color: '#FFFFFF', lineHeight: 13 },
  stepLabel: { fontSize: 12, color: colors.muted, fontWeight: '500', flexShrink: 1 },
  stepLine: {
    flex: 1,
    height: 1.5,
    backgroundColor: colors.border,
    marginHorizontal: 6,
    minWidth: 8,
  },
});
