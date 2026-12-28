import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, Platform, ScrollView } from 'react-native';
import { findDevice, readDeviceInfo } from '../../ble/bleClient';
import { evaluatePostCheck, PostCheckInput, PostCheckResult } from '../../core/postCheck';
import { Candidate, planPostCheckTarget } from '../../core/deviceMatch';
import { Version, formatVersion } from '../../core/version';
import type { DfuRunResult, DfuTarget } from '../../dfu/dfuRunner';
import { Body, Button, Card, KV, Notice, Title } from '../components';

const PLATFORM: 'ios' | 'android' = Platform.OS === 'ios' ? 'ios' : 'android';

/**
 * After a completed transfer: rescan → pick ONLY the flashed device (src/core/deviceMatch.planPostCheckTarget)
 * → read version → evaluatePostCheck (ACCEPTANCE §1.7 / §2.6). Never claims success unless the read-back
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
  const [checking, setChecking] = useState(false);
  const [post, setPost] = useState<PostCheckResult | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [candidate, setCandidate] = useState<Candidate | null>(null);
  const lastInput = useRef<PostCheckInput | null>(null);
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

  const apply = (input: PostCheckInput) => {
    lastInput.current = input;
    if (mounted.current) setPost(evaluatePostCheck(input));
  };

  const verify = useCallback(async () => {
    setChecking(true);
    setNote(null);
    setCandidate(null);
    try {
      // Device reboots into the new application; give it a moment, then scan normal-mode devices.
      await new Promise((r) => setTimeout(r, 3000));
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
        setNote(plan.reason);
        apply({ pkgVersion, readback: null, identity: 'exact' });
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
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
      apply({ pkgVersion, readback, identity: plan.action === 'read' ? 'exact' : 'unconfirmed' });
    } finally {
      if (mounted.current) setChecking(false);
    }
  }, [pkgVersion, target.id, target.mode]);

  useEffect(() => {
    if (result.outcome === 'completed') verify();
  }, [result.outcome, verify]);

  const confirmIdentity = () => {
    if (lastInput.current) apply({ ...lastInput.current, identity: 'user_confirmed' });
  };

  if (result.outcome === 'failed') {
    const f = result.failure;
    return (
      <ScrollView contentContainerStyle={{ padding: 16 }}>
        <Card>
          <Title>{f.title}</Title>
          <Notice level={f.kind === 'bootloader_rejected' || f.kind === 'package_error' ? 'block' : 'warn'}>{f.message}</Notice>
          {f.rescanRecovery && <Button label="重新扫描待恢复设备" onPress={onHome} />}
          {!f.rescanRecovery && f.canRetry && <Button label="返回重试" onPress={onHome} />}
          {!f.canRetry && <Button label="返回首页" kind="secondary" onPress={onHome} />}
        </Card>
      </ScrollView>
    );
  }

  if (result.outcome === 'aborted') {
    return (
      <ScrollView contentContainerStyle={{ padding: 16 }}>
        <Card>
          <Title>升级已取消</Title>
          <Notice level="warn">{result.message}</Notice>
          <Button label="返回扫描" onPress={onHome} />
        </Card>
      </ScrollView>
    );
  }

  return (
    <ScrollView contentContainerStyle={{ padding: 16 }}>
      <Card>
        {checking || !post ? (
          <>
            <Title>传输完成，正在复核…</Title>
            <Body sub>正在重新扫描并连接设备，读取固件版本（升级包版本：{formatVersion(pkgVersion)}）。</Body>
          </>
        ) : (
          <>
            <Title>{post.title}</Title>
            <Notice level={post.passed ? 'ok' : 'warn'}>{post.detail}</Notice>
            {note && <Notice level="info">{note}</Notice>}
            {post.status === 'needs_confirmation' && candidate && (
              <>
                <KV k="名称" v={candidate.name} />
                <KV k="ID" v={candidate.id} />
                <Button label="确认这就是刚升级的设备" onPress={confirmIdentity} />
              </>
            )}
            {post.passed && (
              <Body sub>现在可以回到 AAPS / Loop / Trio / iAPS 重新连接 RileyLink，无需重新配对。</Body>
            )}
            {post.canRecheck && <Button label="重新复核" kind="secondary" onPress={verify} />}
          </>
        )}
        <Button label="返回首页" kind="secondary" onPress={onHome} disabled={checking} />
      </Card>
    </ScrollView>
  );
}
