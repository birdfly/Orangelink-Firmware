import React, { useCallback, useState } from 'react';
import { Platform, Pressable, StatusBar, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { ScanScreen } from './src/ui/screens/ScanScreen';
import { DeviceScreen } from './src/ui/screens/DeviceScreen';
import { UpgradeScreen } from './src/ui/screens/UpgradeScreen';
import { ResultScreen } from './src/ui/screens/ResultScreen';
import { StepIndicator, colors } from './src/ui/components';
import { useLocale } from './src/app/locale';
import { getMessages } from './src/core/i18n';
import type { DfuRunResult, DfuTarget } from './src/dfu/dfuRunner';
import type { PackageSelection } from './src/app/firmwareSource';

/** Single-stack state machine: scan -> device -> upgrade -> result. */
type Screen =
  | { name: 'scan' }
  | { name: 'device'; target: DfuTarget }
  | { name: 'upgrade'; target: DfuTarget; pkg: PackageSelection }
  | { name: 'result'; target: DfuTarget; pkg: PackageSelection; result: DfuRunResult };

const STEP_INDEX: Record<Screen['name'], number> = {
  scan: 0,
  device: 1,
  upgrade: 2,
  result: 3,
};

function AppShell() {
  const insets = useSafeAreaInsets();
  const locale = useLocale();
  const m = getMessages(locale);
  const [screen, setScreen] = useState<Screen>({ name: 'scan' });
  const home = useCallback(() => setScreen({ name: 'scan' }), []);
  const onFinished = useCallback(
    (result: DfuRunResult) =>
      setScreen((s) => (s.name === 'upgrade' ? { name: 'result', target: s.target, pkg: s.pkg, result } : s)),
    [],
  );

  const steps = [m.steps.short.scan, m.steps.short.device, m.steps.short.upgrade, m.steps.short.result];
  const topInset = Math.max(insets.top, Platform.OS === 'android' ? (StatusBar.currentHeight ?? 0) : 0);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <StatusBar barStyle="dark-content" />
      <View style={[appStyles.header, { paddingTop: topInset + 10 }]}>
        <View style={appStyles.brandRow}>
          <View style={appStyles.brandMark}>
            <View style={appStyles.brandMarkInner} />
          </View>
          <Text style={appStyles.brandText}>{m.common.appName}</Text>
          {screen.name === 'device' ? (
            <Pressable
              accessibilityRole="button"
              hitSlop={12}
              onPress={home}
              style={({ pressed }) => [appStyles.backPill, pressed && { opacity: 0.7 }]}
            >
              <Text style={appStyles.backPillText}>‹ {m.common.back}</Text>
            </Pressable>
          ) : null}
        </View>
        <Text style={appStyles.screenTitle}>{m.steps.titles[screen.name]}</Text>
        <StepIndicator steps={steps} currentIndex={STEP_INDEX[screen.name]} />
      </View>
      <View style={appStyles.body}>
        {screen.name === 'scan' && <ScanScreen onSelect={(target) => setScreen({ name: 'device', target })} />}
        {screen.name === 'device' && (
          <DeviceScreen
            target={screen.target}
            onBack={home}
            onStart={(pkg) => setScreen({ name: 'upgrade', target: screen.target, pkg })}
          />
        )}
        {screen.name === 'upgrade' && <UpgradeScreen target={screen.target} pkg={screen.pkg} onFinished={onFinished} />}
        {screen.name === 'result' && (
          <ResultScreen target={screen.target} pkgVersion={screen.pkg.version} result={screen.result} onHome={home} />
        )}
      </View>
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <AppShell />
    </SafeAreaProvider>
  );
}

const appStyles = StyleSheet.create({
  header: {
    paddingBottom: 14,
    paddingHorizontal: 18,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: '#FFFFFF',
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 6,
  },
  brandMark: {
    width: 22,
    height: 22,
    borderRadius: 7,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
  },
  brandMarkInner: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#FFFFFF',
  },
  brandText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.sub,
    flex: 1,
  },
  backPill: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#F3F4F6',
  },
  backPillText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.sub,
  },
  screenTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: colors.text,
    letterSpacing: -0.4,
  },
  body: {
    flex: 1,
    backgroundColor: colors.bg,
  },
});
