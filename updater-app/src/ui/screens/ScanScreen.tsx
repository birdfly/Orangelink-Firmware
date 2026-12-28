import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  BtStatus,
  FoundDevice,
  onBtState,
  requestBlePermissions,
  startScan,
  systemConnectedOrangeLinks,
} from '../../ble/bleClient';
import { useLocale } from '../../app/locale';
import { getMessages } from '../../core/i18n';
import {
  Body,
  Button,
  Card,
  HeroIcon,
  Notice,
  PulseDot,
  ScreenScroll,
  SectionHeader,
  SignalBars,
  StatusBadge,
  colors,
} from '../components';
import type { DfuTarget } from '../../dfu/dfuRunner';

export function ScanScreen({ onSelect }: { onSelect: (t: DfuTarget) => void }) {
  const locale = useLocale();
  const s = getMessages(locale).scanScreen;
  const [perm, setPerm] = useState<'pending' | 'granted' | 'denied'>('pending');
  const [bt, setBt] = useState<BtStatus>('unknown');
  const [devices, setDevices] = useState<Record<string, FoundDevice>>({});
  const [scanError, setScanError] = useState<string | null>(null);
  const [sysConnected, setSysConnected] = useState<{ id: string; name: string }[]>([]);
  const [scanKey, setScanKey] = useState(0);
  const stopRef = useRef<(() => void) | null>(null);

  const askPermission = useCallback(async () => {
    setPerm('pending');
    setPerm((await requestBlePermissions()) ? 'granted' : 'denied');
  }, []);

  useEffect(() => {
    askPermission();
  }, [askPermission]);

  useEffect(() => onBtState(setBt), []);

  useEffect(() => {
    if (perm !== 'granted' || bt !== 'poweredOn') return;
    setDevices({});
    setScanError(null);
    stopRef.current = startScan(
      (d) => setDevices((prev) => ({ ...prev, [d.id]: d })),
      (m) => setScanError(m),
    );
    systemConnectedOrangeLinks().then(setSysConnected);
    return () => {
      stopRef.current?.();
      stopRef.current = null;
    };
  }, [perm, bt, scanKey]);

  const select = (d: FoundDevice) => {
    stopRef.current?.();
    stopRef.current = null;
    onSelect({ id: d.id, name: d.name, mode: d.kind });
  };

  const list = Object.values(devices).sort((a, b) => (b.rssi ?? -999) - (a.rssi ?? -999));
  const normal = list.filter((d) => d.kind === 'normal');
  const recovery = list.filter((d) => d.kind === 'recovery');
  const isScanning = perm === 'granted' && bt === 'poweredOn';
  const nameJoiner = locale === 'zh' ? '、' : ', ';
  const quoteNames = sysConnected.map((d) => (locale === 'zh' ? `“${d.name}”` : `"${d.name}"`)).join(nameJoiner);

  const signalLabels = {
    strong: s.signalStrong,
    good: s.signalGood,
    fair: s.signalFair,
    weak: s.signalWeak,
  };

  return (
    <ScreenScroll>
      {(perm === 'denied' || bt === 'unauthorized') && (
        <Card tone="warn">
          <HeroIcon tone="warn" />
          <Text style={scanStyles.alertTitle}>{s.permissionTitle}</Text>
          <Body sub center>
            {Platform.OS === 'android' ? s.permissionBodyAndroid : s.permissionBodyIos}
          </Body>
          <Button label={s.openSettings} onPress={() => Linking.openSettings()} />
          <Button label={s.retryPermission} kind="secondary" onPress={askPermission} />
        </Card>
      )}
      {perm === 'granted' && bt === 'poweredOff' && (
        <Card tone="warn">
          <HeroIcon tone="warn" />
          <Text style={scanStyles.alertTitle}>{s.btOffTitle}</Text>
          <Body sub center>
            {s.btOffBody}
          </Body>
          {Platform.OS === 'android' && (
            <Button
              label={s.openBtSettings}
              onPress={() =>
                Linking.sendIntent('android.settings.BLUETOOTH_SETTINGS').catch(() => Linking.openSettings())
              }
            />
          )}
        </Card>
      )}
      {bt === 'unsupported' && (
        <View style={{ marginBottom: 12 }}>
          <Notice level="block">{s.btUnsupported}</Notice>
        </View>
      )}

      {sysConnected.length > 0 && (
        <View style={{ marginBottom: 12 }}>
          <Notice level="warn">{s.sysConnectedWarning(quoteNames)}</Notice>
        </View>
      )}

      <Card>
        <SectionHeader
          title={s.devicesTitle}
          right={
            <View style={scanStyles.scanPill}>
              {isScanning ? <PulseDot color={colors.okDot} size={7} /> : null}
              <Text style={[scanStyles.scanPillText, isScanning && { color: colors.ok, marginLeft: 6 }]}>
                {isScanning ? s.scanningBadge : s.waitingBadge}
              </Text>
            </View>
          }
        />
        {normal.length === 0 ? (
          <View style={scanStyles.emptyBox}>
            {isScanning ? <ActivityIndicator size="small" color={colors.primary} style={{ marginBottom: 10 }} /> : null}
            <Body muted center>
              {isScanning ? s.scanningEmpty : s.waitingEmpty}
            </Body>
          </View>
        ) : (
          normal.map((d, idx) => (
            <DeviceRow key={d.id} d={d} first={idx === 0} signalLabels={signalLabels} onPress={() => select(d)} />
          ))
        )}
      </Card>

      {recovery.length > 0 && (
        <Card tone="warn">
          <SectionHeader
            title={s.recoveryTitle}
            right={<StatusBadge label={s.recoveryBadge} tone="warn" />}
          />
          <Body muted style={{ marginBottom: 8 }}>
            {s.recoveryBody}
          </Body>
          {recovery.map((d, idx) => (
            <DeviceRow key={d.id} d={d} recovery first={idx === 0} signalLabels={signalLabels} onPress={() => select(d)} />
          ))}
        </Card>
      )}

      {scanError && (
        <View style={{ marginBottom: 12 }}>
          <Notice level="block">{s.scanError(scanError)}</Notice>
        </View>
      )}

      <Card>
        <SectionHeader title={s.troubleshootTitle} />
        {s.troubleshootSteps.map((step, i) => (
          <View key={i} style={[scanStyles.tipRow, i < s.troubleshootSteps.length - 1 && { marginBottom: 10 }]}>
            <View style={scanStyles.tipNum}>
              <Text style={scanStyles.tipNumText}>{i + 1}</Text>
            </View>
            <Text style={scanStyles.tipText}>{step}</Text>
          </View>
        ))}
        <Button label={s.rescan} kind="secondary" onPress={() => setScanKey((k) => k + 1)} style={{ marginTop: 14 }} />
      </Card>
    </ScreenScroll>
  );
}

function DeviceRow({
  d,
  recovery,
  first,
  signalLabels,
  onPress,
}: {
  d: FoundDevice;
  recovery?: boolean;
  first?: boolean;
  signalLabels: { strong: string; good: string; fair: string; weak: string };
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [
        scanStyles.deviceRow,
        !first && scanStyles.deviceRowBorder,
        pressed && { backgroundColor: colors.surfaceSubtle },
      ]}
    >
      <View
        style={[
          scanStyles.deviceIcon,
          { backgroundColor: recovery ? colors.warnBg : colors.primarySoft },
        ]}
      >
        <Text style={[scanStyles.deviceIconText, { color: recovery ? colors.warnDot : colors.primary }]}>
          {recovery ? '!' : 'OL'}
        </Text>
      </View>
      <View style={{ flex: 1, marginRight: 10 }}>
        <Text style={scanStyles.deviceName} numberOfLines={1}>
          {d.name}
        </Text>
        <Text style={scanStyles.deviceId} numberOfLines={1}>
          {d.id}
        </Text>
      </View>
      <SignalBars rssi={d.rssi} labels={signalLabels} />
      <Text style={scanStyles.chevron}>›</Text>
    </Pressable>
  );
}

const scanStyles = StyleSheet.create({
  container: {
    padding: 16,
    paddingBottom: 28,
  },
  alertTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.text,
    textAlign: 'center',
    marginBottom: 6,
  },
  scanPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: '#F3F4F6',
  },
  scanPillText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.muted,
  },
  emptyBox: {
    paddingVertical: 26,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: colors.divider,
  },
  deviceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 8,
    marginHorizontal: -8,
    borderRadius: 12,
  },
  deviceRowBorder: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.divider,
  },
  deviceIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  deviceIconText: {
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  deviceName: {
    fontSize: 15.5,
    fontWeight: '700',
    color: colors.text,
    marginBottom: 2,
  },
  deviceId: {
    fontSize: 11.5,
    color: colors.muted,
    fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }),
  },
  chevron: {
    fontSize: 22,
    color: '#9CA3AF',
    marginLeft: 10,
    fontWeight: '400',
    lineHeight: 24,
  },
  tipRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  tipNum: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
    marginTop: 1,
  },
  tipNumText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.primary,
  },
  tipText: {
    flex: 1,
    fontSize: 13.5,
    lineHeight: 19.5,
    color: colors.sub,
  },
});
