import React, { useEffect, useRef, useState } from 'react';
import { Alert, BackHandler, StyleSheet, Text, View } from 'react-native';
import { useKeepAwake } from 'expo-keep-awake';
import { DfuRunResult, DfuRunner, DfuTarget } from '../../dfu/dfuRunner';
import { DfuFailureSource, DfuStateName, resolveDfuFailure } from '../../core/dfuErrors';
import { PackageSelection, revalidatePackage } from '../../app/firmwareSource';
import { useLocale } from '../../app/locale';
import { getMessages } from '../../core/i18n';
import { Button, Card, Notice, PulseDot, ScreenScroll, StatusBadge, colors } from '../components';

type StageKey = DfuStateName | 'preparing' | 'searchingRecovery';

function milestoneIndex(stage: StageKey): number {
  switch (stage) {
    case 'preparing':
    case 'connecting':
    case 'starting':
    case 'searchingRecovery':
      return 0;
    case 'enablingDfuMode':
      return 1;
    case 'uploading':
      return 2;
    case 'validating':
    case 'disconnecting':
    case 'completed':
      return 3;
    case 'aborted':
      return -1;
  }
}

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
  const locale = useLocale();
  const u = getMessages(locale).upgradeScreen;
  const [stageKey, setStageKey] = useState<StageKey>('preparing');
  const [percent, setPercent] = useState(0);
  const [speed, setSpeed] = useState<number | null>(null);
  const [retryState, setRetryState] = useState<{ n: number; max: number } | null>(null);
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
          onState: (s) => setStageKey(s),
          onProgress: (p) => {
            const v = Number.isFinite(p.percent) ? Math.round(p.percent) : 0;
            setPercent(Math.max(0, Math.min(100, v)));
            setSpeed(p.avgSpeed);
          },
          onRetry: (n, max) => setRetryState({ n, max }),
          onSearchingRecovery: () => setStageKey('searchingRecovery'),
        },
        () => revalidatePackage(pkg),
      )
      .then(onFinished)
      .catch((e: unknown) => {
        const source: DfuFailureSource = {
          type: 'unexpected',
          rawMessage: String((e as Error)?.message ?? e),
        };
        onFinished({
          outcome: 'failed',
          source,
          failure: resolveDfuFailure(source),
        });
      });
  }, [target, pkg, onFinished]);

  const confirmAbort = useRef(() => {});
  confirmAbort.current = () => {
    const um = getMessages().upgradeScreen;
    Alert.alert(um.abortAlertTitle, um.abortAlertBody, [
      { text: um.abortAlertContinue, style: 'cancel' },
      { text: um.abortAlertConfirm, style: 'destructive', onPress: () => runner().abort() },
    ]);
  };

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      confirmAbort.current();
      return true;
    });
    return () => sub.remove();
  }, []);

  const milestones = [
    u.milestones.connect,
    u.milestones.bootloader,
    u.milestones.upload,
    u.milestones.verify,
  ];
  const activeMilestone = milestoneIndex(stageKey);

  return (
    <ScreenScroll>
      <Card style={upgStyles.heroCard}>
        <View style={upgStyles.statusRow}>
          <PulseDot color={colors.primary} size={8} />
          <Text style={upgStyles.stageText}>{u.stages[stageKey]}</Text>
        </View>
        <Text style={upgStyles.targetName}>{u.title(target.name)}</Text>

        <Text style={upgStyles.percentText}>
          {percent}
          <Text style={upgStyles.percentSign}>%</Text>
        </Text>

        <View style={upgStyles.progressTrack}>
          <View style={[upgStyles.progressFill, { width: `${percent}%` }]} />
        </View>

        <View style={upgStyles.metaRow}>
          {speed != null && speed > 0 ? (
            <StatusBadge label={u.avgSpeed((speed / 1024).toFixed(1))} tone="neutral" />
          ) : (
            <View />
          )}
        </View>

        <View style={upgStyles.milestoneRow}>
          {milestones.map((label, idx) => {
            const done = activeMilestone > idx || stageKey === 'completed';
            const active = activeMilestone === idx && stageKey !== 'completed';
            return (
              <View key={label} style={upgStyles.milestoneItem}>
                <View
                  style={[
                    upgStyles.milestoneBar,
                    done && { backgroundColor: colors.okDot },
                    active && { backgroundColor: colors.primary },
                  ]}
                />
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.8}
                  style={[
                    upgStyles.milestoneLabel,
                    done && { color: colors.ok, fontWeight: '600' },
                    active && { color: colors.primary, fontWeight: '700' },
                  ]}
                >
                  {label}
                </Text>
              </View>
            );
          })}
        </View>

        {retryState && <Notice level="warn">{u.retryBanner(retryState.n, retryState.max)}</Notice>}
        <Notice level="info">{u.keepAwakeNotice}</Notice>
        <Button label={u.cancelButton} kind="danger" onPress={() => confirmAbort.current()} style={{ marginTop: 16 }} />
      </Card>
    </ScreenScroll>
  );
}

const upgStyles = StyleSheet.create({
  container: {
    padding: 16,
    paddingBottom: 28,
  },
  heroCard: {
    paddingTop: 22,
    paddingBottom: 18,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  stageText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.primary,
    marginLeft: 8,
  },
  targetName: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.text,
    textAlign: 'center',
  },
  percentText: {
    fontSize: 52,
    fontWeight: '800',
    color: colors.text,
    textAlign: 'center',
    marginTop: 14,
    marginBottom: 12,
    fontVariant: ['tabular-nums'],
    letterSpacing: -1.5,
  },
  percentSign: {
    fontSize: 26,
    fontWeight: '700',
    color: colors.muted,
  },
  progressTrack: {
    height: 12,
    backgroundColor: '#E5E7EB',
    borderRadius: 6,
    overflow: 'hidden',
  },
  progressFill: {
    height: 12,
    backgroundColor: colors.primary,
    borderRadius: 6,
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    minHeight: 24,
    marginTop: 10,
  },
  milestoneRow: {
    flexDirection: 'row',
    marginTop: 16,
    marginBottom: 6,
  },
  milestoneItem: {
    flex: 1,
    paddingHorizontal: 3,
    alignItems: 'center',
  },
  milestoneBar: {
    width: '100%',
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.border,
    marginBottom: 6,
  },
  milestoneLabel: {
    fontSize: 11.5,
    color: colors.muted,
    fontWeight: '500',
  },
});
