/**
 * Firmware package sources: bundled 3.5 (expo-asset, SHA-256 pinned) or a local zip (expo-document-picker).
 * Verification itself is the unit-tested pure function src/core/dfuPackage.ts.
 */
import { Asset } from 'expo-asset';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import bundledZip from '../../assets/firmware/orangePro_dfu_sw3.5_hw1.1.zip';
import { BUNDLED_FIRMWARE } from '../core/bundledFirmware';
import { PackageReport, parseFileNameVersion, verifyDfuPackage } from '../core/dfuPackage';
import { Version } from '../core/version';
import { getMessages } from '../core/i18n';

export interface PackageSelection {
  source: 'bundled' | 'custom';
  fileUri: string;
  fileName: string;
  report: PackageReport;
  version: Version | null;
  hw: Version | null;
}

export const FILE_TOO_LARGE_CODE = 'FILE_TOO_LARGE' as const;

const MAX_ZIP_BYTES = 2 * 1024 * 1024;

async function readBytes(uri: string): Promise<Uint8Array> {
  const f = new File(uri);
  if (typeof f.size === 'number' && f.size > MAX_ZIP_BYTES) {
    const err = new Error(getMessages().runtime.fileTooLarge) as Error & { code?: string };
    err.code = FILE_TOO_LARGE_CODE;
    throw err;
  }
  return new Uint8Array(await f.arrayBuffer());
}

export async function loadBundledPackage(): Promise<PackageSelection> {
  const asset = Asset.fromModule(bundledZip);
  await asset.downloadAsync();
  const uri = asset.localUri ?? asset.uri;
  const bytes = await readBytes(uri);
  const report = verifyDfuPackage(bytes, { expectedZipSha256: BUNDLED_FIRMWARE.sha256 });
  return {
    source: 'bundled',
    fileUri: uri,
    fileName: BUNDLED_FIRMWARE.fileName,
    report,
    version: BUNDLED_FIRMWARE.version,
    hw: BUNDLED_FIRMWARE.hw,
  };
}

export interface PickedFile {
  uri: string;
  name: string;
}

/** Opens the system picker. Returns null if the user cancelled. */
export async function pickZipFile(): Promise<PickedFile | null> {
  const res = await DocumentPicker.getDocumentAsync({
    type: ['application/zip', 'application/x-zip-compressed', 'application/octet-stream'],
    copyToCacheDirectory: true,
    multiple: false,
  });
  if (res.canceled || !res.assets?.length) return null;
  return { uri: res.assets[0].uri, name: res.assets[0].name };
}

export async function loadLocalPackage(file: PickedFile): Promise<PackageSelection> {
  const bytes = await readBytes(file.uri);
  const report = verifyDfuPackage(bytes);
  const parsed = parseFileNameVersion(file.name);
  return {
    source: 'custom',
    fileUri: file.uri,
    fileName: file.name,
    report,
    version: parsed?.sw ?? null,
    hw: parsed?.hw ?? null,
  };
}

/**
 * Re-read the exact file that will be handed to the native DFU library and verify it again
 * (bundled: against the pin; custom: against the hash recorded when it was loaded).
 */
export async function revalidatePackage(sel: PackageSelection): Promise<boolean> {
  try {
    const expected = sel.source === 'bundled' ? BUNDLED_FIRMWARE.sha256 : sel.report.zipSha256;
    return verifyDfuPackage(await readBytes(sel.fileUri), { expectedZipSha256: expected }).ok;
  } catch {
    return false;
  }
}
