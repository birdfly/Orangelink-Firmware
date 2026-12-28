/**
 * Device identity matching — never flash / verify a device other than the intended one.
 *
 * Address relation (firmware source, nrf_dfu_ble.c gap_address_change): the bootloader advertises with
 * `addr.addr[0] += 1` — the least-significant octet (= last octet of an Android MAC string) incremented
 * as uint8, wrapping 0xFF→0x00 with no carry. Nordic's Android BootloaderScannerFactory does the same.
 */
import { Locale, getMessages } from './i18n';

export interface Candidate {
  id: string;
  name: string;
  kind: 'normal' | 'recovery';
}

export interface MatchCriteria {
  preferId?: string;
  preferName?: string;
  /** Only when no preferId/preferName is given: accept the single candidate. Default false. */
  allowSingleFallback?: boolean;
}

export function selectDevice(cands: readonly Candidate[], c: MatchCriteria): Candidate | null {
  if (c.preferId || c.preferName) {
    if (c.preferId) {
      const want = c.preferId.toUpperCase();
      const byId = cands.find((d) => d.id.toUpperCase() === want);
      if (byId) return byId;
    }
    if (c.preferName) {
      const byName = cands.find((d) => d.name === c.preferName);
      if (byName) return byName;
    }
    return null;
  }
  if (c.allowSingleFallback && cands.length === 1) return cands[0];
  return null;
}

const MAC_RE = /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/i;

function shiftLastOctet(mac: string, delta: number): string | null {
  if (!MAC_RE.test(mac)) return null;
  const parts = mac.toUpperCase().split(':');
  const last = (parseInt(parts[5], 16) + delta + 256) & 0xff;
  parts[5] = last.toString(16).toUpperCase().padStart(2, '0');
  return parts.join(':');
}

/** Bootloader address = app address with LSB +1 (uint8 wrap). Inverse for Android MAC strings. */
export function appMacFromBootloaderMac(mac: string): string | null {
  return shiftLastOctet(mac, -1);
}

export function bootloaderMacFromAppMac(mac: string): string | null {
  return shiftLastOctet(mac, +1);
}

/** How an automatic retry may find the device in bootloader. null = cannot match safely → stop. */
export function recoveryRetryCriteria(o: {
  platform: 'ios' | 'android';
  startedInRecovery: boolean;
  targetId: string;
  altName?: string;
}): MatchCriteria | null {
  if (o.startedInRecovery) return { preferId: o.targetId };
  if (o.platform === 'ios') return o.altName ? { preferName: o.altName } : null;
  const boot = bootloaderMacFromAppMac(o.targetId);
  return boot ? { preferId: boot } : null;
}

export type PostCheckTargetPlan =
  | { action: 'read'; deviceId: string }
  | { action: 'confirm'; device: Candidate }
  | { action: 'unverified'; reason: string };

/** Which normal-mode device (if any) may be read back after DFU. `found` = normal-mode scan results. */
export function planPostCheckTarget(
  o: {
    platform: 'ios' | 'android';
    startedMode: 'normal' | 'recovery';
    targetId: string;
    found: readonly Candidate[];
  },
  locale?: Locale,
): PostCheckTargetPlan {
  const dm = getMessages(locale).deviceMatch;
  const normals = o.found.filter((d) => d.kind === 'normal');
  const exact = (id: string): PostCheckTargetPlan => {
    const d = selectDevice(normals, { preferId: id });
    return d ? { action: 'read', deviceId: d.id } : { action: 'unverified', reason: dm.targetNotFound(id) };
  };
  if (o.startedMode === 'normal') return exact(o.targetId);
  if (o.platform === 'android') {
    const app = appMacFromBootloaderMac(o.targetId);
    if (!app) return { action: 'unverified', reason: dm.cannotDeriveAppMac };
    return exact(app);
  }
  // iOS: bootloader and app have unrelated CoreBluetooth identifiers → needs the user's confirmation.
  if (normals.length === 1) return { action: 'confirm', device: normals[0] };
  if (normals.length === 0) {
    return { action: 'unverified', reason: dm.noNormalDevice };
  }
  return { action: 'unverified', reason: dm.multipleNormalDevices };
}
