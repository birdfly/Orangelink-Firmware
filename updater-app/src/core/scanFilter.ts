/**
 * Advertisement classification — ACCEPTANCE §1.1.
 *  normal   : advertises the IPS service (any name, renamed devices included)
 *  recovery : name == 'OrangeProDfu', or name starts with the app's alt DFU name prefix, or advertises FE59 only
 *  ignore   : everything else
 */
import { ALT_DFU_NAME_PREFIX, BOOTLOADER_ADV_NAME, DFU_SERVICE_UUID, IPS_SERVICE_UUID } from './constants';

export interface AdvertisementLike {
  name?: string | null;
  localName?: string | null;
  serviceUUIDs?: readonly string[] | null;
}

export type ScanClass = 'normal' | 'recovery' | 'ignore';

export interface ScanFilterOptions {
  /** Prefix of the alternative DFU advertising name requested by the app. */
  altDfuNamePrefix?: string;
}

export const DEFAULT_SCAN_FILTER_OPTIONS: ScanFilterOptions = { altDfuNamePrefix: ALT_DFU_NAME_PREFIX };

const BASE_SUFFIX = '-0000-1000-8000-00805F9B34FB';

/** Normalize 16/32/128-bit UUID strings to uppercase 128-bit form. */
export function normalizeUuid(uuid: string): string {
  const u = uuid.trim().toUpperCase();
  if (/^[0-9A-F]{4}$/.test(u)) return `0000${u}${BASE_SUFFIX}`;
  if (/^[0-9A-F]{8}$/.test(u)) return `${u}${BASE_SUFFIX}`;
  return u;
}

export function classifyAdvertisement(adv: AdvertisementLike, opts: ScanFilterOptions = {}): ScanClass {
  const uuids = (adv.serviceUUIDs ?? []).map(normalizeUuid);
  if (uuids.includes(IPS_SERVICE_UUID)) return 'normal';

  const names = [adv.name, adv.localName].filter((n): n is string => typeof n === 'string' && n.length > 0);
  if (names.some((n) => n === BOOTLOADER_ADV_NAME)) return 'recovery';
  const prefix = opts.altDfuNamePrefix;
  if (prefix && names.some((n) => n.startsWith(prefix))) return 'recovery';
  if (uuids.length === 1 && uuids[0] === DFU_SERVICE_UUID) return 'recovery';
  return 'ignore';
}

export interface AdvRecord extends AdvertisementLike {
  rssi?: number | null;
}

/** Merge repeated advertisements / scan responses of the same device id (name lives in the scan response). */
export function mergeAdvertisement(prev: AdvRecord | undefined, next: AdvRecord): AdvRecord {
  const pick = (a: string | null | undefined, b: string | null | undefined) => (b && b.length > 0 ? b : a ?? null);
  const uuids = new Set([...(prev?.serviceUUIDs ?? []), ...(next.serviceUUIDs ?? [])].map(normalizeUuid));
  return {
    name: pick(prev?.name, next.name),
    localName: pick(prev?.localName, next.localName),
    serviceUUIDs: [...uuids],
    rssi: next.rssi ?? prev?.rssi ?? null,
  };
}
