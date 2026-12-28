import React, { useEffect, useRef, useState } from 'react';
import { Alert, BackHandler, ScrollView, Text, View } from 'react-native';
import { useKeepAwake } from 'expo-keep-awake';
import { DfuRunResult, DfuRunner, DfuTarget } from '../../dfu/dfuRunner';
import type { DfuStateName } from '../../core/dfuErrors';
import { PackageSelection, revalidatePackage } from '../../app/firmwareSource';
import { Body, Button, Card, Notice, Title, colors } from '../components';

const STAGE_LABEL: Record<DfuStateName, string> = {
  connecting: '正在连接设备',
  starting: '正在启动升级',
  enablingDfuMode: '正在让设备进入升级模式',
  uploading: '正在传输固件',
  validating: '正在校验固件',
  disconnecting: '正在断开，设备将重启',
  completed: '传输完成',
  aborted: '已取消',
};

export function UpgradeScreen({
  target,
  pkg,
  onFinished,
}: {
  target: DfuTarget;
  pkg: PackageSelection;
  onFinished: (r: DfuRunResult) => void;
}) {
  useKeepAwake();
  const [stage, setStage] = useState<string>('准备中');
  const [percent, setPercent] = useState(0);
  const [speed, setSpeed] = useState<number | null>(null);
  const [retryInfo, setRetryInfo] = useState<string | null>(null);
  const runnerRef = useRef<DfuRunner | null>(null);
  const runner = () => (runnerRef.current ??= new DfuRunner());
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    runner()
      .run(
        target,
        pkg.fileUri,
        {
          onState: (s) => setStage(STAGE_LABEL[s]),
          onProgress: (p) => {
            const v = Number.isFinite(p.percent) ? Math.round(p.percent) : 0;
            setPercent(Math.max(0, Math.min(100, v)));
            setSpeed(p.avgSpeed);
          },
          onRetry: (n, max) => setRetryInfo(`传输中断，正在自动重试（第 ${n}/${max} 次）`),
          onSearchingRecovery: () => setStage('正在寻找待恢复设备'),
        },
        () => revalidatePackage(pkg),
      )
      .then(onFinished)
      .catch((e: unknown) =>
        onFinished({
          outcome: 'failed',
          failure: {
            kind: 'transfer_interrupted',
            title: '升级过程出现异常',
            message:
              `内部错误：${String((e as Error)?.message ?? e)}。设备可能处于“待恢复”状态，请重新扫描；` +
              '若扫描不到待恢复设备，说明仍在运行旧固件。约 120 秒无操作后设备会自动回到旧固件。',
            canRetry: true,
            rescanRecovery: true,
          },
        }),
      );
  }, [target, pkg, onFinished]);

  const confirmAbort = () =>
    Alert.alert('取消升级？', '如果已经开始传输，设备会停在“待恢复”状态，可以稍后重新扫描继续；约 120 秒无操作会自动回到旧固件。', [
      { text: '继续升级', style: 'cancel' },
      { text: '取消升级', style: 'destructive', onPress: () => runner().abort() },
    ]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      confirmAbort();
      return true;
    });
    return () => sub.remove();
  }, []);

  return (
    <ScrollView contentContainerStyle={{ padding: 16 }}>
      <Card>
        <Title>正在升级 {target.name}</Title>
        <Body>{stage}</Body>
        <View style={{ height: 14, backgroundColor: colors.border, borderRadius: 7, marginTop: 16, overflow: 'hidden' }}>
          <View style={{ width: `${percent}%`, height: 14, backgroundColor: colors.primary }} />
        </View>
        <Text style={{ fontSize: 32, fontWeight: '700', color: colors.text, marginTop: 12, textAlign: 'center' }}>
          {percent}%
        </Text>
        {speed != null && speed > 0 && (
          <Body sub>平均速度 {(speed / 1024).toFixed(1)} KB/s</Body>
        )}
        {retryInfo && <Notice level="warn">{retryInfo}</Notice>}
        <Notice level="info">
          请保持本页面打开、设备靠近手机。屏幕会保持常亮；切到后台时 iOS 会继续传输，Android 会在通知栏显示进度。
        </Notice>
        <Button label="取消升级" kind="danger" onPress={confirmAbort} />
      </Card>
    </ScrollView>
  );
}
