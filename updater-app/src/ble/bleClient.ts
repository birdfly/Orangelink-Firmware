/**
 * BLE access (react-native-ble-plx): permissions, scan + classify, version/battery read, device search.
 * Protocol facts: ACCEPTANCE "已核实的设备事实"; parsing/classification live in src/core (unit-tested).
 */
import { PermissionsAndroid, Platform } from 'react-native';
import { BleManager, Device, State, Subscription } from 'react-native-ble-plx';
import {
  BAS_SERVICE_UUID,
  BATTERY_LEVEL_CHAR_UUID,
  BOOTLOADER_ADV_NAME,
  DEFAULT_DEVICE_NAME,
  IPS_SERVICE_UUID,
  NUS_RX_CHAR_UUID,
  NUS_SERVICE_UUID,
  NUS_TX_CHAR_UUID,
} from '../core/constants';
import { AdvRecord, classifyAdvertisement, DEFAULT_SCAN_FILTER_OPTIONS, mergeAdvertisement } from '../core/scanFilter';
import { MatchCriteria, selectDevice } from '../core/deviceMatch';
import { DeviceFrame, FACTORY_EXIT_WRITE, VERSION_QUERY_WRITES, parseDeviceFrame } from '../core/deviceFrames';
import { base64Decode, base64Encode } from '../core/bytes';
import { Version } from '../core/version';
import { getMessages } from '../core/i18n';

let manager: BleManager | null = null;
export function getBle(): BleManager {
  if (!manager) manager = new BleManager();
  return manager;
}

export type BtStatus = 'poweredOn' | 'poweredOff' | 'unauthorized' | 'unsupported' | 'unknown';

export function mapBtState(s: State): BtStatus {
  switch (s) {
    case State.PoweredOn:
      return 'poweredOn';
    case State.PoweredOff:
      return 'poweredOff';
    case State.Unauthorized:
      return 'unauthorized';
    case State.Unsupported:
      return 'unsupported';
    default:
      return 'unknown';
  }
}

export function onBtState(listener: (s: BtStatus) => void): () => void {
  const sub = getBle().onStateChange((s) => listener(mapBtState(s)), true);
  return () => sub.remove();
}

/** Android runtime permissions (iOS asks automatically on first BLE use). Returns false if denied. */
export async function requestBlePermissions(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const api = typeof Platform.Version === 'number' ? Platform.Version : parseInt(String(Platform.Version), 10);
  try {
    if (api >= 31) {
      const res = await PermissionsAndroid.requestMultiple([
        PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
        PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
      ]);
      return Object.values(res).every((r) => r === PermissionsAndroid.RESULTS.GRANTED);
    }
    const r = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION);
    return r === PermissionsAndroid.RESULTS.GRANTED;
  } catch {
    return false;
  }
}

/** Android 13+: progress notification of the DFU foreground service. Denial is not fatal. */
export async function requestNotificationPermission(): Promise<void> {
  if (Platform.OS !== 'android') return;
  const api = typeof Platform.Version === 'number' ? Platform.Version : parseInt(String(Platform.Version), 10);
  if (api < 33) return;
  try {
    await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
  } catch {
    // ignore
  }
}

export interface FoundDevice {
  id: string;
  name: string;
  kind: 'normal' | 'recovery';
  rssi: number | null;
}

function toFound(id: string, adv: AdvRecord): FoundDevice | null {
  const kind = classifyAdvertisement(adv, DEFAULT_SCAN_FILTER_OPTIONS);
  if (kind === 'ignore') return null;
  return {
    id,
    name: adv.localName || adv.name || (kind === 'recovery' ? BOOTLOADER_ADV_NAME : DEFAULT_DEVICE_NAME),
    kind,
    rssi: adv.rssi ?? null,
  };
}

/**
 * Starts a continuous scan; returns a stop function.
 * allowDuplicates so that the scan response (which carries the device name, app_ble.c srdata) and fresh RSSI
 * are seen; packets are merged per device id (mergeAdvertisement keeps the last non-empty name).
 */
export function startScan(onFound: (d: FoundDevice) => void, onError: (message: string) => void): () => void {
  const ble = getBle();
  let stopped = false;
  const records = new Map<string, AdvRecord>();
  ble
    .startDeviceScan(null, { allowDuplicates: true }, (error, device: Device | null) => {
      if (stopped) return;
      if (error) {
        onError(error.message);
        return;
      }
      if (!device) return;
      const merged = mergeAdvertisement(records.get(device.id), {
        name: device.name,
        localName: device.localName,
        serviceUUIDs: device.serviceUUIDs,
        rssi: device.rssi,
      });
      records.set(device.id, merged);
      const f = toFound(device.id, merged);
      if (f) onFound(f);
    })
    .catch((e: unknown) => onError(String((e as Error)?.message ?? e)));
  return () => {
    stopped = true;
    ble.stopDeviceScan().catch(() => undefined);
  };
}

/** iOS: OrangeLinks already connected to this phone by another app (e.g. Loop/Trio/iAPS). */
export async function systemConnectedOrangeLinks(): Promise<{ id: string; name: string }[]> {
  if (Platform.OS !== 'ios') return [];
  try {
    const list = await getBle().connectedDevices([IPS_SERVICE_UUID]);
    return list.map((d) => ({ id: d.id, name: d.localName || d.name || DEFAULT_DEVICE_NAME }));
  } catch {
    return [];
  }
}

/**
 * Scan for devices of `kind` until the device matching `criteria` is found or timeout.
 * `best` is chosen by the pure selectDevice(): with preferId/preferName it is NEVER another device;
 * single-device fallback only with criteria.allowSingleFallback (default off).
 */
export function findDevice(opts: {
  kind: 'normal' | 'recovery';
  criteria: MatchCriteria;
  timeoutMs: number;
  isCancelled?: () => boolean;
}): Promise<{ best: FoundDevice | null; all: FoundDevice[] }> {
  return new Promise((resolve) => {
    const seen = new Map<string, FoundDevice>();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      stop();
      clearTimeout(timer);
      clearInterval(poll);
      const all = [...seen.values()];
      const hit = selectDevice(all, opts.criteria);
      resolve({ best: hit ? seen.get(hit.id) ?? null : null, all });
    };
    const stop = startScan(
      (d) => {
        if (d.kind !== opts.kind) return;
        seen.set(d.id, d);
        if ((opts.criteria.preferId || opts.criteria.preferName) && selectDevice([d], opts.criteria)) finish();
      },
      () => undefined,
    );
    const timer = setTimeout(finish, opts.timeoutMs);
    const poll = setInterval(() => {
      if (opts.isCancelled?.()) finish();
    }, 300);
  });
}

export interface DeviceInfo {
  fw: Version;
  hw: Version;
  batteryPercent: number | null;
  name: string | null;
}

const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function writeRx(deviceId: string, bytes: readonly number[]): Promise<void> {
  const ble = getBle();
  const value = base64Encode(Uint8Array.from(bytes));
  try {
    await ble.writeCharacteristicWithResponseForDevice(deviceId, NUS_SERVICE_UUID, NUS_RX_CHAR_UUID, value);
  } catch {
    await ble.writeCharacteristicWithoutResponseForDevice(deviceId, NUS_SERVICE_UUID, NUS_RX_CHAR_UUID, value);
  }
}

export const READ_VERSION_TIMEOUT_CODE = 'READ_VERSION_TIMEOUT' as const;

/**
 * Connect, read FW/HW (version frame or ≥3.3 status push, whichever first) and BAS battery, then disconnect.
 * Always leaves factory mode (0xCC) and disconnects, also on error.
 */
export async function readDeviceInfo(deviceId: string, frameTimeoutMs = 6000): Promise<DeviceInfo> {
  const ble = getBle();
  let sub: Subscription | null = null;
  let connected = false;
  try {
    const dev = await ble.connectToDevice(deviceId, { timeout: 10000 });
    connected = true;
    await dev.discoverAllServicesAndCharacteristics();

    let timer: ReturnType<typeof setTimeout> | undefined;
    const framePromise = new Promise<DeviceFrame>((resolve, reject) => {
      timer = setTimeout(() => {
        const err = new Error(getMessages().runtime.readVersionTimeout) as Error & { code?: string };
        err.code = READ_VERSION_TIMEOUT_CODE;
        reject(err);
      }, frameTimeoutMs);
      sub = ble.monitorCharacteristicForDevice(deviceId, NUS_SERVICE_UUID, NUS_TX_CHAR_UUID, (err, ch) => {
        if (err) {
          reject(err);
          return;
        }
        if (!ch?.value) return;
        let f: DeviceFrame | null = null;
        try {
          f = parseDeviceFrame(base64Decode(ch.value));
        } catch {
          f = null; // malformed notification payload: ignore it
        }
        if (f) resolve(f);
      });
    });
    framePromise.catch(() => undefined); // avoid unhandled rejection while writing

    await delay(300); // let the CCCD write settle
    for (const w of VERSION_QUERY_WRITES) {
      await writeRx(deviceId, w);
      await delay(150);
    }
    let frame: DeviceFrame;
    try {
      frame = await framePromise;
    } finally {
      if (timer) clearTimeout(timer);
    }

    let batteryPercent: number | null = null;
    try {
      const c = await ble.readCharacteristicForDevice(deviceId, BAS_SERVICE_UUID, BATTERY_LEVEL_CHAR_UUID);
      if (c.value) {
        const b = base64Decode(c.value);
        if (b.length >= 1 && b[0] <= 100) batteryPercent = b[0];
      }
    } catch {
      batteryPercent = null;
    }
    return { fw: frame.fw, hw: frame.hw, batteryPercent, name: dev.localName || dev.name || null };
  } finally {
    if (connected) {
      try {
        await writeRx(deviceId, FACTORY_EXIT_WRITE);
      } catch {
        // ignore
      }
    }
    (sub as Subscription | null)?.remove();
    try {
      await ble.cancelDeviceConnection(deviceId);
    } catch {
      // already disconnected
    }
  }
}
