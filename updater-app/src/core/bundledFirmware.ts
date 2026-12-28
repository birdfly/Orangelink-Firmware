/**
 * Metadata for the firmware package bundled in assets/firmware/.
 * The init packet fw_version is always 0xFF (ACCEPTANCE §1.6), so the version comes from here.
 * When replacing the bundled firmware, update ALL fields (see README "替换内置固件").
 */
import { ver, Version } from './version';

export interface BundledFirmwareMeta {
  readonly fileName: string;
  /** SHA-256 of the whole zip file, lowercase hex. */
  readonly sha256: string;
  readonly version: Version;
  readonly hw: Version;
}

export const BUNDLED_FIRMWARE: BundledFirmwareMeta = {
  fileName: 'orangePro_dfu_sw3.5_hw1.1.zip',
  sha256: 'bef633d865d80d220ea9770c56e454aa531cc91c2db5b792c93987fadff5da55',
  version: ver(3, 5),
  hw: ver(1, 1),
};

/** Latest known firmware = bundled one. Used for the "已是最新" hint. */
export const LATEST_FIRMWARE_VERSION: Version = BUNDLED_FIRMWARE.version;
