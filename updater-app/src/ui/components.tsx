import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, ViewStyle } from 'react-native';

export const colors = {
  bg: '#F6F7F9',
  card: '#FFFFFF',
  text: '#1B1F24',
  sub: '#5B6472',
  primary: '#E8730C',
  primaryDisabled: '#F2C29A',
  danger: '#C62828',
  dangerBg: '#FDECEA',
  warn: '#8A5A00',
  warnBg: '#FFF4D6',
  ok: '#1B7F3B',
  okBg: '#E7F6EC',
  border: '#E3E6EA',
};

export function Card({ children, style }: { children: React.ReactNode; style?: ViewStyle }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Title({ children }: { children: React.ReactNode }) {
  return <Text style={styles.title}>{children}</Text>;
}

export function Body({ children, sub }: { children: React.ReactNode; sub?: boolean }) {
  return <Text style={[styles.body, sub && { color: colors.sub }]}>{children}</Text>;
}

export function Button({
  label,
  onPress,
  disabled,
  kind = 'primary',
  loading,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  kind?: 'primary' | 'secondary' | 'danger';
  loading?: boolean;
}) {
  const bg =
    kind === 'primary' ? (disabled ? colors.primaryDisabled : colors.primary) : kind === 'danger' ? colors.danger : '#FFF';
  const fg = kind === 'secondary' ? colors.text : '#FFF';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: bg, opacity: pressed ? 0.8 : 1 },
        kind === 'secondary' && { borderWidth: 1, borderColor: colors.border },
      ]}
    >
      {loading ? <ActivityIndicator color={fg} /> : <Text style={[styles.buttonText, { color: fg }]}>{label}</Text>}
    </Pressable>
  );
}

export function Notice({ level, children }: { level: 'ok' | 'warn' | 'block' | 'info'; children: React.ReactNode }) {
  const map = {
    ok: [colors.okBg, colors.ok],
    warn: [colors.warnBg, colors.warn],
    block: [colors.dangerBg, colors.danger],
    info: ['#EEF2F7', colors.sub],
  } as const;
  const [bg, fg] = map[level];
  return (
    <View style={[styles.notice, { backgroundColor: bg }]}>
      <Text style={{ color: fg, fontSize: 14, lineHeight: 20 }}>{children}</Text>
    </View>
  );
}

export function CheckRow({ checked, label, onToggle }: { checked: boolean; label: string; onToggle: () => void }) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      onPress={onToggle}
      style={styles.checkRow}
    >
      <Text style={[styles.checkBox, checked && { color: colors.primary }]}>{checked ? '☑' : '☐'}</Text>
      <Text style={styles.checkLabel}>{label}</Text>
    </Pressable>
  );
}

export function KV({ k, v }: { k: string; v: string }) {
  return (
    <View style={styles.kv}>
      <Text style={styles.k}>{k}</Text>
      <Text style={styles.v}>{v}</Text>
    </View>
  );
}

export const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.card,
    borderRadius: 12,
    padding: 16,
    marginBottom: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  title: { fontSize: 17, fontWeight: '600', color: colors.text, marginBottom: 8 },
  body: { fontSize: 15, lineHeight: 22, color: colors.text },
  button: {
    minHeight: 48,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    marginTop: 8,
  },
  buttonText: { fontSize: 16, fontWeight: '600' },
  notice: { borderRadius: 8, padding: 10, marginTop: 8 },
  checkRow: { flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 8 },
  checkBox: { fontSize: 22, marginRight: 10, color: colors.sub, lineHeight: 24 },
  checkLabel: { flex: 1, fontSize: 15, lineHeight: 22, color: colors.text },
  kv: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4 },
  k: { color: colors.sub, fontSize: 15 },
  v: { color: colors.text, fontSize: 15, fontWeight: '500', flexShrink: 1, textAlign: 'right' },
});
