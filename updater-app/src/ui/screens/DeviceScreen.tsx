import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, View } from 'react-native';
import { DeviceInfo, READ_VERSION_TIMEOUT_CODE, readDeviceInfo, requestNotificationPermission } from '../../ble/bleClient';
import {
  FILE_TOO_LARGE_CODE,
  PackageSelection,
  loadBundledPackage,
  loadLocalPackage,
  pickZipFile,
} from '../../app/firmwareSource';
import { useLocale } from '../../app/locale';
import { getMessages } from '../../core/i18n';
import { GateChecklist, evaluateGate, getChecklistLabels } from '../../core/gate';
import { formatPackageIssue } from '../../core/dfuPackage';
import { formatVersion } from '../../core/version';
import {
  BatteryPill,
  Body,
  Button,
  Card,
  CheckRow,
  KV,
  Notice,
  ScreenScroll,
  SectionHeader,
  StatusBadge,
  colors,
} from '../components';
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
  const locale = useLocale();
  const m = getMessages(locale);
  const d = m.deviceScreen;
  const checklistLabels = getChecklistLabels(locale);
  const recovery = target.mode === 'recovery';

  type InfoErrorState = { kind: 'timeout' } | { kind: 'raw'; message: string };
  type PkgErrorState =
    | { source: 'bundled' | 'file'; kind: 'file_too_large' }
    | { source: 'bundled' | 'file'; kind: 'raw'; message: string };

  const [info, setInfo] = useState<DeviceInfo | null>(null);
  const [infoState, setInfoState] = useState<'idle' | 'loading' | 'error'>(recovery ? 'idle' : 'loading');
  const [infoError, setInfoError] = useState<InfoErrorState | null>(null);
  const [pkg, setPkg] = useState<PackageSelection | null>(null);
  const [pkgError, setPkgError] = useState<PkgErrorState | null>(null);
  const [pkgLoading, setPkgLoading] = useState(true);
  const [checklist, setChecklist] = useState<GateChecklist>(EMPTY_CHECKLIST);
  const [reflashConfirmed, setReflashConfirmed] = useState(false);

  const readInfo = useCallback(async () => {
    if (recovery) return;
    setInfoState('loading');
    setInfoError(null);
    setReflashConfirmed(false);
    try {
      setInfo(await readDeviceInfo(target.id));
      setInfoState('idle');
    } catch (e) {
      setInfo(null);
      if ((e as { code?: string })?.code === READ_VERSION_TIMEOUT_CODE) {
        setInfoError({ kind: 'timeout' });
      } else {
        setInfoError({ kind: 'raw', message: String((e as Error)?.message ?? e) });
      }
      setInfoState('error');
    }
  }, [recovery, target.id]);

  const selectBundled = useCallback(async () => {
    setPkg(null);
    setReflashConfirmed(false);
    setPkgLoading(true);
    setPkgError(null);
    try {
      setPkg(await loadBundledPackage());
    } catch (e) {
      setPkg(null);
      if ((e as { code?: string })?.code === FILE_TOO_LARGE_CODE) {
        setPkgError({ source: 'bundled', kind: 'file_too_large' });
      } else {
        setPkgError({ source: 'bundled', kind: 'raw', message: String((e as Error)?.message ?? e) });
      }
    } finally {
      setPkgLoading(false);
      setReflashConfirmed(false);
    }
  }, []);

  const pickLocal = useCallback(async () => {
    setPkgError(null);
    try {
      const file = await pickZipFile();
      if (!file) return;
      setPkg(null);
      setReflashConfirmed(false);
      setPkgLoading(true);
      setPkg(await loadLocalPackage(file));
    } catch (e) {
      setPkg(null);
      if ((e as { code?: string })?.code === FILE_TOO_LARGE_CODE) {
        setPkgError({ source: 'file', kind: 'file_too_large' });
      } else {
        setPkgError({ source: 'file', kind: 'raw', message: String((e as Error)?.message ?? e) });
      }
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
      evaluateGate(
        {
          mode: target.mode,
          device: info ? { fw: info.fw, hw: info.hw, batteryPercent: info.batteryPercent } : null,
          pkg: pkg ? { verified: pkg.report.ok, version: pkg.version, hw: pkg.hw } : null,
          checklist,
          reflashConfirmed,
        },
        locale,
      ),
    [target.mode, info, pkg, checklist, reflashConfirmed, locale],
  );

  const start = () => {
    if (!pkg || !gate.canStart) return;
    const warnings = gate.issues.filter((i) => i.severity === 'warn').map((i) => `• ${i.message}`);
    Alert.alert(
      d.startAlertTitle,
      [
        d.startAlertIntro(pkg.fileName, formatVersion(pkg.version, locale), target.name),
        ...warnings,
        d.startAlertFooter,
      ].join('\n\n'),
      [
        { text: m.common.cancel, style: 'cancel' },
        {
          text: d.startAlertConfirm,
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
    Alert.alert(d.reflashAlertTitle, d.reflashAlertBody, [
      { text: m.common.cancel, style: 'cancel' },
      { text: d.reflashAlertConfirm, style: 'destructive', onPress: () => setReflashConfirmed(true) },
    ]);

  const checkedCount =
    Number(checklist.rileyLinkDisconnected) + Number(checklist.noActiveBolus) + Number(checklist.nearbyAndPhoneCharged);
  const pkgIssuesLocalized = useMemo(
    () => pkg?.report.issues.map((i) => ({ code: i.code, message: formatPackageIssue(i.code, locale) })) ?? [],
    [pkg, locale],
  );

  const infoErrorText = infoError
    ? d.readFailed(infoError.kind === 'timeout' ? m.runtime.readVersionTimeout : infoError.message)
    : null;
  const pkgErrorText = pkgError
    ? pkgError.source === 'bundled'
      ? d.readBundledError(pkgError.kind === 'file_too_large' ? m.runtime.fileTooLarge : pkgError.message)
      : d.readFileError(pkgError.kind === 'file_too_large' ? m.runtime.fileTooLarge : pkgError.message)
    : null;

  return (
    <ScreenScroll>
      <Card tone={recovery ? 'warn' : 'default'}>
        <SectionHeader
          title={target.name}
          right={
            <StatusBadge
              label={recovery ? d.modeRecovery : d.modeNormal}
              tone={recovery ? 'warn' : 'info'}
            />
          }
        />
        {recovery ? (
          <Notice level="warn">{d.recoveryNotice}</Notice>
        ) : infoState === 'loading' ? (
          <View style={devStyles.loadingRow}>
            <ActivityIndicator color={colors.primary} style={{ marginRight: 10 }} />
            <Body sub>{d.readingInfo}</Body>
          </View>
        ) : info ? (
          <>
            <View style={devStyles.statGrid}>
              <View style={devStyles.statCell}>
                <Text style={devStyles.statLabel}>{d.fwLabel}</Text>
                <Text style={devStyles.statValue}>{formatVersion(info.fw, locale)}</Text>
              </View>
              <View style={devStyles.statDivider} />
              <View style={devStyles.statCell}>
                <Text style={devStyles.statLabel}>{d.hwLabel}</Text>
                <Text style={devStyles.statValue}>{formatVersion(info.hw, locale)}</Text>
              </View>
              <View style={devStyles.statDivider} />
              <View style={devStyles.statCell}>
                <Text style={devStyles.statLabel}>{d.batteryLabel}</Text>
                <BatteryPill percent={info.batteryPercent} unknownLabel={d.batteryUnreadable} />
              </View>
            </View>
            <Body muted style={{ marginTop: 10 }}>
              {d.disconnectedNote}
            </Body>
          </>
        ) : (
          <>
            <Notice level="block">{infoErrorText}</Notice>
            <Body muted style={{ marginTop: 8 }}>
              {d.readFailedHint}
            </Body>
            <Button label={d.reread} kind="secondary" onPress={readInfo} />
          </>
        )}
      </Card>

      <Card>
        <SectionHeader
          title={d.packageTitle}
          right={
            pkg ? (
              <StatusBadge
                label={pkg.source === 'bundled' ? d.sourceBundled : d.sourceCustom}
                tone={pkg.source === 'bundled' ? 'brand' : 'neutral'}
              />
            ) : undefined
          }
        />
        {pkgLoading && (
          <View style={devStyles.loadingRow}>
            <ActivityIndicator color={colors.primary} style={{ marginRight: 10 }} />
            <Body sub>{d.validatingPackage}</Body>
          </View>
        )}
        {pkg && (
          <>
            {info && pkg.version && pkg.report.ok ? (
              <View style={devStyles.upgradeBanner}>
                <Text style={devStyles.upgradeBannerLabel}>{d.upgradePreviewLabel}</Text>
                <View style={devStyles.upgradeVersions}>
                  <Text style={devStyles.versionOld}>FW {formatVersion(info.fw, locale)}</Text>
                  <Text style={devStyles.versionArrow}>→</Text>
                  <Text style={devStyles.versionNew}>FW {formatVersion(pkg.version, locale)}</Text>
                </View>
              </View>
            ) : null}
            <KV k={d.sourceLabel} v={pkg.source === 'bundled' ? d.sourceBundled : d.sourceCustom} />
            <KV k={d.fileLabel} v={pkg.fileName} divider />
            <KV
              k={d.versionLabel}
              v={pkg.version ? formatVersion(pkg.version, locale) : d.unknownVersionValue}
              divider
            />
            <KV k={d.targetHwLabel} v={pkg.hw ? formatVersion(pkg.hw, locale) : m.common.unknown} divider />
            <KV k={d.shaLabel} v={`${pkg.report.zipSha256.slice(0, 16)}…`} mono divider />
            {pkg.report.ok ? (
              <Notice level="ok">{d.packageOk(pkg.source === 'bundled')}</Notice>
            ) : (
              pkgIssuesLocalized.map((i) => (
                <Notice key={i.code} level="block">
                  {i.message}
                </Notice>
              ))
            )}
          </>
        )}
        {pkgErrorText && <Notice level="block">{pkgErrorText}</Notice>}
        <Button label={d.pickLocalZip} kind="ghost" onPress={pickLocal} style={{ marginTop: 12 }} />
        {pkg?.source === 'custom' && <Button label={d.useBundled} kind="secondary" onPress={selectBundled} />}
      </Card>

      <Card>
        <SectionHeader
          title={d.checklistTitle}
          right={<StatusBadge label={`${checkedCount}/3`} tone={checkedCount === 3 ? 'ok' : 'neutral'} />}
        />
        {(['rileyLinkDisconnected', 'noActiveBolus', 'nearbyAndPhoneCharged'] as const).map((k, idx, arr) => (
          <CheckRow
            key={k}
            checked={checklist[k]}
            label={checklistLabels[k]}
            last={idx === arr.length - 1}
            onToggle={() => setChecklist((c) => ({ ...c, [k]: !c[k] }))}
          />
        ))}
      </Card>

      <Card tone={gate.issues.length === 0 ? 'ok' : 'default'}>
        <SectionHeader title={d.gateTitle} />
        {gate.issues.length === 0 && <Notice level="ok">{d.gateAllOk}</Notice>}
        {gate.issues.map((i) => (
          <Notice key={i.code} level={i.severity}>
            {i.message}
          </Notice>
        ))}
        {gate.needsReflashConfirm && (
          <Button label={d.confirmReflashButton} kind="secondary" onPress={confirmReflash} />
        )}
        <Button label={d.startUpdate} onPress={start} disabled={!gate.canStart} />
        <Button label={d.backToScan} kind="ghost" onPress={onBack} />
      </Card>
    </ScreenScroll>
  );
}

const devStyles = StyleSheet.create({
  container: {
    padding: 16,
    paddingBottom: 28,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
  },
  statGrid: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceSubtle,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.divider,
    paddingVertical: 14,
    paddingHorizontal: 8,
  },
  statCell: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: 4,
    alignItems: 'center',
  },
  statDivider: {
    width: 1,
    height: 30,
    backgroundColor: colors.border,
  },
  statLabel: {
    fontSize: 11.5,
    fontWeight: '500',
    color: colors.muted,
    marginBottom: 4,
  },
  statValue: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
  upgradeBanner: {
    backgroundColor: colors.primarySoft,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.primaryBorder,
    paddingVertical: 12,
    paddingHorizontal: 14,
    marginBottom: 10,
    alignItems: 'center',
  },
  upgradeBannerLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.primary,
    marginBottom: 4,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  upgradeVersions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  versionOld: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.sub,
    fontVariant: ['tabular-nums'],
  },
  versionArrow: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.primary,
    marginHorizontal: 12,
  },
  versionNew: {
    fontSize: 19,
    fontWeight: '800',
    color: colors.text,
    fontVariant: ['tabular-nums'],
  },
});
