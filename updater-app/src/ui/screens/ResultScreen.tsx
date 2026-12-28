import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { findDevice, readDeviceInfo } from '../../ble/bleClient';
import { useLocale } from '../../app/locale';
import { getMessages } from '../../core/i18n';
import { evaluatePostCheck, PostCheckInput } from '../../core/postCheck';
import { Candidate, planPostCheckTarget } from '../../core/deviceMatch';
import { Version, formatVersion } from '../../core/version';
import type { DfuRunResult, DfuTarget } from '../../dfu/dfuRunner';
import { Body, Button, Card, HeroIcon, KV, Notice, Title, colors } from '../components';

const PLATFORM: 'ios' | 'android' = Platform.OS === 'ios' ? 'ios' : 'android';

/**
 * After a completed transfer: rescan -> pick ONLY the flashed device (src/core/deviceMatch.planPostCheckTarget)
 * -> read version -> evaluatePostCheck (ACCEPTANCE §1.7 / §2.6). Never claims success unless the read-back
 * proves it for the right device.
 */
export function ResultScreen({
  target,
  pkgVersion,
  result,
  onHome,
}: {
  target: DfuTarget;
  pkgVersion: Version | null;
  result: DfuRunResult;
  onHome: () => void;
}) {
  const locale = useLocale();
  const r = getMessages(locale).resultScreen;
  const [checking, setChecking] = useState(false);
  const [postInput, setPostInput] = useState<PostCheckInput | null>(null);
  const [foundForNote, setFoundForNote] = useState<Candidate[] | null>(null);
  const [candidate, setCandidate] = useState<Candidate | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Block the Android back button while re-checking (the scan / connection would keep running otherwise).
  useEffect(() => {
    if (!checking) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => sub.remove();
  }, [checking]);

  const verify = useCallback(async () => {
    setChecking(true);
    setFoundForNote(null);
    setCandidate(null);
    try {
      // Device reboots into the new application; give it a moment, then scan normal-mode devices.
      await new Promise((resolve) => setTimeout(resolve, 3000));
      if (!mounted.current) return;
      const { all } = await findDevice({
        kind: 'normal',
        // Stop early only when the exact expected device shows up; otherwise collect for the full window.
        criteria: target.mode === 'normal' ? { preferId: target.id } : {},
        timeoutMs: 25000,
        isCancelled: () => !mounted.current,
      });
      if (!mounted.current) return;
      const plan = planPostCheckTarget({ platform: PLATFORM, startedMode: target.mode, targetId: target.id, found: all });
      if (plan.action === 'unverified') {
        setFoundForNote(all);
        setPostInput({ pkgVersion, readback: null, identity: 'exact' });
        return;
      }
      const deviceId = plan.action === 'read' ? plan.deviceId : plan.device.id;
      if (plan.action === 'confirm') setCandidate(plan.device);
      let readback: { fw: Version; hw: Version } | null = null;
      for (let i = 0; i < 2 && !readback && mounted.current; i++) {
        try {
          const info = await readDeviceInfo(deviceId);
          readback = { fw: info.fw, hw: info.hw };
        } catch {
          await new Promise((resolve) => setTimeout(resolve, 1500));
        }
      }
      if (mounted.current) {
        setPostInput({ pkgVersion, readback, identity: plan.action === 'read' ? 'exact' : 'unconfirmed' });
      }
    } finally {
      if (mounted.current) setChecking(false);
    }
  }, [pkgVersion, target.id, target.mode]);

  useEffect(() => {
    if (result.outcome === 'completed') verify();
  }, [result.outcome, verify]);

  const confirmIdentity = () => {
    setPostInput((prev) => (prev ? { ...prev, identity: 'user_confirmed' } : prev));
  };

  const post = useMemo(
    () => (postInput ? evaluatePostCheck(postInput, locale) : null),
    [postInput, locale],
  );

  const note = useMemo(() => {
    if (!foundForNote) return null;
    const plan = planPostCheckTarget(
      { platform: PLATFORM, startedMode: target.mode, targetId: target.id, found: foundForNote },
      locale,
    );
    return plan.action === 'unverified' ? plan.reason : null;
  }, [foundForNote, target.mode, target.id, locale]);

  if (result.outcome === 'failed') {
    const f = result.failure;
    const isCritical = f.kind === 'bootloader_rejected' || f.kind === 'package_error';
    return (
      <ScrollView contentContainerStyle={resStyles.container}>
        <Card tone={isCritical ? 'danger' : 'warn'}>
          <HeroIcon tone={isCritical ? 'block' : 'warn'} />
          <Title center>{f.title}</Title>
          <Notice level={isCritical ? 'block' : 'warn'}>{f.message}</Notice>
          {f.rescanRecovery && <Button label={r.scanRecoveryButton} onPress={onHome} />}
          {!f.rescanRecovery && f.canRetry && <Button label={r.backAndRetryButton} onPress={onHome} />}
          {!f.canRetry && <Button label={r.backHomeButton} kind="secondary" onPress={onHome} />}
        </Card>
      </ScrollView>
    );
  }

  if (result.outcome === 'aborted') {
    return (
      <ScrollView contentContainerStyle={resStyles.container}>
        <Card tone="warn">
          <HeroIcon tone="warn" />
          <Title center>{r.abortedTitle}</Title>
          <Notice level="warn">{result.message}</Notice>
          <Button label={r.backToScanButton} onPress={onHome} />
        </Card>
      </ScrollView>
    );
  }

  return (
    <ScrollView contentContainerStyle={resStyles.container}>
      <Card tone={checking || !post ? 'default' : post.passed ? 'ok' : 'warn'}>
        {checking || !post ? (
          <>
            <HeroIcon tone="loading" />
            <Title center>{r.checkingTitle}</Title>
            <Body sub center>
              {r.checkingBody(formatVersion(pkgVersion, locale))}
            </Body>
          </>
        ) : (
          <>
            <HeroIcon tone={post.passed ? 'ok' : 'warn'} />
            <Title center>{post.title}</Title>
            <Notice level={post.passed ? 'ok' : 'warn'}>{post.detail}</Notice>
            {note && <Notice level="info">{note}</Notice>}
            {postInput?.readback && post.passed && (
              <View style={resStyles.summaryBox}>
                <KV k={r.fwLabel} v={formatVersion(postInput.readback.fw, locale)} />
                <KV k={r.hwLabel} v={formatVersion(postInput.readback.hw, locale)} divider />
              </View>
            )}
            {post.status === 'needs_confirmation' && candidate && (
              <>
                <View style={resStyles.summaryBox}>
                  <KV k={r.nameLabel} v={candidate.name} />
                  <KV k={r.idLabel} v={candidate.id} mono divider />
                </View>
                <Button label={r.confirmIdentityButton} onPress={confirmIdentity} />
              </>
            )}
            {post.passed && (
              <Body muted center style={{ marginTop: 12 }}>
                {r.reconnectTip}
              </Body>
            )}
            {post.canRecheck && <Button label={r.recheckButton} kind="secondary" onPress={verify} />}
          </>
        )}
        <Button label={r.backHomeButton} kind="ghost" onPress={onHome} disabled={checking} />
      </Card>
    </ScrollView>
  );
}

const resStyles = StyleSheet.create({
  container: {
    padding: 16,
    paddingBottom: 28,
  },
  summaryBox: {
    marginTop: 12,
    backgroundColor: colors.surfaceSubtle,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.divider,
    paddingHorizontal: 14,
    paddingVertical: 4,
  },
});
