import React, { useCallback, useState } from 'react';
import { Platform, SafeAreaView, StatusBar, Text, View } from 'react-native';
import { ScanScreen } from './src/ui/screens/ScanScreen';
import { DeviceScreen } from './src/ui/screens/DeviceScreen';
import { UpgradeScreen } from './src/ui/screens/UpgradeScreen';
import { ResultScreen } from './src/ui/screens/ResultScreen';
import { colors } from './src/ui/components';
import type { DfuRunResult, DfuTarget } from './src/dfu/dfuRunner';
import type { PackageSelection } from './src/app/firmwareSource';

/** Single-stack state machine: 扫描 → 设备 → 升级 → 结果. */
type Screen =
  | { name: 'scan' }
  | { name: 'device'; target: DfuTarget }
  | { name: 'upgrade'; target: DfuTarget; pkg: PackageSelection }
  | { name: 'result'; target: DfuTarget; pkg: PackageSelection; result: DfuRunResult };

const TITLES: Record<Screen['name'], string> = {
  scan: '选择设备',
  device: '设备信息',
  upgrade: '升级中',
  result: '结果',
};

export default function App() {
  const [screen, setScreen] = useState<Screen>({ name: 'scan' });
  const home = useCallback(() => setScreen({ name: 'scan' }), []);
  const onFinished = useCallback(
    (result: DfuRunResult) =>
      setScreen((s) => (s.name === 'upgrade' ? { name: 'result', target: s.target, pkg: s.pkg, result } : s)),
    [],
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
      <StatusBar barStyle="dark-content" />
      <View
        style={{
          paddingTop: Platform.OS === 'android' ? (StatusBar.currentHeight ?? 0) + 8 : 8,
          paddingBottom: 8,
          paddingHorizontal: 16,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
          backgroundColor: '#FFF',
        }}
      >
        <Text style={{ fontSize: 13, color: colors.sub }}>OrangeLink 升级助手</Text>
        <Text style={{ fontSize: 20, fontWeight: '700', color: colors.text }}>{TITLES[screen.name]}</Text>
      </View>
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
    </SafeAreaView>
  );
}
