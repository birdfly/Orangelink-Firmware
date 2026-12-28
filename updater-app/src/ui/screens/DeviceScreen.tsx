import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, ScrollView } from 'react-native';
import { DeviceInfo, readDeviceInfo, requestNotificationPermission } from '../../ble/bleClient';
import { PackageSelection, loadBundledPackage, loadLocalPackage, pickZipFile } from '../../app/firmwareSource';
import { CHECKLIST_LABELS, GateChecklist, evaluateGate } from '../../core/gate';
import { formatVersion } from '../../core/version';
import { Body, Button, Card, CheckRow, KV, Notice, Title } from '../components';
import type { DfuTarget } from '../../dfu/dfuRunner';

const EMPTY_CHECKLIST: GateChecklist = {
  rileyLinkDisconnected: false,
  noActiveBolus: false,
  nearbyAndPhoneCharged: false,
};

export function DeviceScreen({
  target,
  onBack,
  onStart,
}: {
  target: DfuTarget;
  onBack: () => void;
  onStart: (pkg: PackageSelection) => void;
}) {
  const recovery = target.mode === 'recovery';
  const [info, setInfo] = useState<DeviceInfo | null>(null);
  const [infoState, setInfoState] = useState<'idle' | 'loading' | 'error'>(recovery ? 'idle' : 'loading');
  const [infoError, setInfoError] = useState<string | null>(null);
  const [pkg, setPkg] = useState<PackageSelection | null>(null);
  const [pkgError, setPkgError] = useState<string | null>(null);
  const [pkgLoading, setPkgLoading] = useState(true);
  const [checklist, setChecklist] = useState<GateChecklist>(EMPTY_CHECKLIST);
  const [reflashConfirmed, setReflashConfirmed] = useState(false);

  const readInfo = useCallback(async () => {
    if (recovery) return;
    setInfoState('loading');
    setInfoError(null);
    setReflashConfirmed(false); // a fresh read invalidates an earlier "re-flash same version" confirmation
    try {
      setInfo(await readDeviceInfo(target.id));
      setInfoState('idle');
    } catch (e) {
      setInfo(null);
      setInfoError(String((e as Error)?.message ?? e));
      setInfoState('error');
    }
  }, [recovery, target.id]);

  const selectBundled = useCallback(async () => {
    setPkg(null); // never show / gate on the previous package while switching
    setReflashConfirmed(false);
    setPkgLoading(true);
    setPkgError(null);
    try {
      setPkg(await loadBundledPackage());
    } catch (e) {
      setPkg(null);
      setPkgError(`读取内置升级包失败：${String((e as Error)?.message ?? e)}`);
    } finally {
      setPkgLoading(false);
      setReflashConfirmed(false);
    }
  }, []);

  const pickLocal = useCallback(async () => {
    setPkgError(null);
    try {
      const file = await pickZipFile();
      if (!file) return; // cancelled: keep the current package
      setPkg(null);
      setReflashConfirmed(false);
      setPkgLoading(true);
      setPkg(await loadLocalPackage(file));
    } catch (e) {
      setPkg(null);
      setPkgError(`读取文件失败：${String((e as Error)?.message ?? e)}`);
    } finally {
      setPkgLoading(false);
    }
  }, []);

  useEffect(() => {
    readInfo();
    selectBundled();
  }, [readInfo, selectBundled]);

  const gate = useMemo(
    () =>
      evaluateGate({
        mode: target.mode,
        device: info ? { fw: info.fw, hw: info.hw, batteryPercent: info.batteryPercent } : null,
        pkg: pkg ? { verified: pkg.report.ok, version: pkg.version, hw: pkg.hw } : null,
        checklist,
        reflashConfirmed,
      }),
    [target.mode, info, pkg, checklist, reflashConfirmed],
  );

  const start = () => {
    if (!pkg || !gate.canStart) return;
    const warnings = gate.issues.filter((i) => i.severity === 'warn').map((i) => `• ${i.message}`);
    Alert.alert(
      '开始升级？',
      [
        `将把 ${pkg.fileName}（${formatVersion(pkg.version)}）刷入“${target.name}”。`,
        ...warnings,
        '升级过程中请保持本页面打开、设备靠近手机。',
      ].join('\n\n'),
      [
        { text: '取消', style: 'cancel' },
        {
          text: '开始升级',
          style: 'destructive',
          onPress: async () => {
            await requestNotificationPermission();
            onStart(pkg);
          },
        },
      ],
    );
  };

  const confirmReflash = () =>
    Alert.alert('重刷相同版本？', '设备已经是这个版本。一般不需要重刷，确定要继续吗？', [
      { text: '取消', style: 'cancel' },
      { text: '确定重刷', style: 'destructive', onPress: () => setReflashConfirmed(true) },
    ]);

  return (
    <ScrollView contentContainerStyle={{ padding: 16 }}>
      <Card>
        <Title>{target.name}</Title>
        {recovery ? (
          <Notice level="warn">
            待恢复设备（bootloader）：无法读取版本和电量，将直接刷写所选升级包。约 120 秒无操作后设备会自动回到旧固件。
          </Notice>
        ) : infoState === 'loading' ? (
          <Body sub>正在连接并读取版本和电量…</Body>
        ) : info ? (
          <>
            <KV k="固件版本" v={formatVersion(info.fw)} />
            <KV k="硬件版本" v={formatVersion(info.hw)} />
            <KV k="电量" v={info.batteryPercent == null ? '无法读取' : `${info.batteryPercent}%`} />
            <Body sub>已读取完毕并断开连接。</Body>
          </>
        ) : (
          <>
            <Notice level="block">读取失败：{infoError}</Notice>
            <Body sub>请确认 AAPS / Loop / Trio / iAPS 没有连着设备，且设备在手机旁边。</Body>
            <Button label="重新读取" kind="secondary" onPress={readInfo} />
          </>
        )}
      </Card>

      <Card>
        <Title>升级包</Title>
        {pkgLoading && <Body sub>正在校验升级包…</Body>}
        {pkg && (
          <>
            <KV k="来源" v={pkg.source === 'bundled' ? '内置' : '本地文件'} />
            <KV k="文件" v={pkg.fileName} />
            <KV k="版本" v={pkg.version ? formatVersion(pkg.version) : '未知版本'} />
            <KV k="适用硬件" v={pkg.hw ? formatVersion(pkg.hw) : '未知'} />
            {pkg.report.ok ? (
              <Notice level="ok">
                本地校验通过：仅含应用固件、hw_version=52、sd_req 含 0xB8、大小与 SHA-256 一致、签名有效
                {pkg.source === 'bundled' ? '、文件 SHA-256 与内置记录一致' : ''}。
              </Notice>
            ) : (
              pkg.report.issues.map((i) => (
                <Notice key={i.code} level="block">
                  {i.message}
                </Notice>
              ))
            )}
            <Body sub>SHA-256：{pkg.report.zipSha256.slice(0, 16)}…</Body>
          </>
        )}
        {pkgError && <Notice level="block">{pkgError}</Notice>}
        <Button label="选择本地 zip（高级）" kind="secondary" onPress={pickLocal} />
        {pkg?.source === 'custom' && <Button label="改用内置固件" kind="secondary" onPress={selectBundled} />}
      </Card>

      <Card>
        <Title>升级前确认</Title>
        {(Object.keys(CHECKLIST_LABELS) as (keyof GateChecklist)[]).map((k) => (
          <CheckRow
            key={k}
            checked={checklist[k]}
            label={CHECKLIST_LABELS[k]}
            onToggle={() => setChecklist((c) => ({ ...c, [k]: !c[k] }))}
          />
        ))}
      </Card>

      <Card>
        <Title>检查结果</Title>
        {gate.issues.length === 0 && <Notice level="ok">全部检查通过，可以开始升级。</Notice>}
        {gate.issues.map((i) => (
          <Notice key={i.code} level={i.severity}>
            {i.message}
          </Notice>
        ))}
        {gate.needsReflashConfirm && <Button label="我确认要重刷相同版本" kind="secondary" onPress={confirmReflash} />}
        <Button label="开始升级" onPress={start} disabled={!gate.canStart} />
        <Button label="返回扫描" kind="secondary" onPress={onBack} />
      </Card>
    </ScrollView>
  );
}
