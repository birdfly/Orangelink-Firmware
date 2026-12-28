import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import {
  BtStatus,
  FoundDevice,
  onBtState,
  requestBlePermissions,
  startScan,
  systemConnectedOrangeLinks,
} from '../../ble/bleClient';
import { Body, Button, Card, Notice, Title, colors } from '../components';
import type { DfuTarget } from '../../dfu/dfuRunner';

export function ScanScreen({ onSelect }: { onSelect: (t: DfuTarget) => void }) {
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

  return (
    <ScrollView contentContainerStyle={{ padding: 16 }}>
      {(perm === 'denied' || bt === 'unauthorized') && (
        <Card>
          <Title>需要蓝牙权限</Title>
          <Body>
            {Platform.OS === 'android'
              ? '请在系统设置中允许本应用使用“附近设备”（蓝牙）权限，否则无法扫描 OrangeLink。'
              : '请在“设置 > 隐私与安全性 > 蓝牙”中允许本应用使用蓝牙。'}
          </Body>
          <Button label="去系统设置" onPress={() => Linking.openSettings()} />
          <Button label="我已开启，重试" kind="secondary" onPress={askPermission} />
        </Card>
      )}
      {perm === 'granted' && bt === 'poweredOff' && (
        <Card>
          <Title>蓝牙已关闭</Title>
          <Body>请打开手机蓝牙后再扫描。</Body>
          {Platform.OS === 'android' && <Button label="打开蓝牙设置" onPress={() => Linking.sendIntent('android.settings.BLUETOOTH_SETTINGS').catch(() => Linking.openSettings())} />}
        </Card>
      )}
      {bt === 'unsupported' && <Notice level="block">此设备不支持低功耗蓝牙（BLE）。</Notice>}

      {sysConnected.length > 0 && (
        <Notice level="warn">
          检测到本机已有其他 App 连接着 {sysConnected.map((d) => `“${d.name}”`).join('、')}。
          OrangeLink 同时只允许 1 个蓝牙连接，请先在 Loop / Trio / iAPS 中断开 RileyLink，然后点“重新扫描”。
        </Notice>
      )}

      <Card>
        <Title>OrangeLink 设备</Title>
        {normal.length === 0 && <Body sub>{bt === 'poweredOn' && perm === 'granted' ? '正在扫描…' : '等待蓝牙就绪…'}</Body>}
        {normal.map((d) => (
          <DeviceRow key={d.id} d={d} onPress={() => select(d)} />
        ))}
      </Card>

      {recovery.length > 0 && (
        <Card>
          <Title>待恢复设备</Title>
          <Body sub>这些设备停在升级模式（bootloader），可以选中后继续刷写。约 120 秒无操作会自动回到旧固件。</Body>
          {recovery.map((d) => (
            <DeviceRow key={d.id} d={d} onPress={() => select(d)} />
          ))}
        </Card>
      )}

      {scanError && <Notice level="block">扫描出错：{scanError}</Notice>}

      <Card>
        <Title>扫不到？</Title>
        <Body sub>
          OrangeLink 同时只允许 1 个蓝牙连接。如果 AAPS / Loop / Trio / iAPS 正连着它，设备不会广播，这里就扫不到。
          请先在这些 App 中断开 RileyLink（或暂时关闭其蓝牙连接），让设备靠近手机，再点“重新扫描”。
        </Body>
        <Button label="重新扫描" kind="secondary" onPress={() => setScanKey((k) => k + 1)} />
      </Card>
    </ScrollView>
  );
}

function DeviceRow({ d, onPress }: { d: FoundDevice; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => ({
        paddingVertical: 12,
        borderTopWidth: 1,
        borderTopColor: colors.border,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={{ fontSize: 16, fontWeight: '600', color: colors.text }}>{d.name}</Text>
        <Text style={{ color: colors.sub }}>{d.rssi != null ? `${d.rssi} dBm` : ''}</Text>
      </View>
      <Text style={{ color: colors.sub, fontSize: 12, marginTop: 2 }}>{d.id}</Text>
    </Pressable>
  );
}
