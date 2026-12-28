/**
 * Verified device facts (see ACCEPTANCE.md "已核实的设备事实").
 * Pure TS, no RN imports.
 */
import { ver } from './version';

/** Normal-mode advertised service (app_ble.c m_adv_uuids). */
export const IPS_SERVICE_UUID = '0235733B-99C5-4197-B856-69219C2A3845';
export const DEFAULT_DEVICE_NAME = 'OrangePro';

/** Nordic Secure DFU service (16-bit FE59) and buttonless-without-bonds characteristic. */
export const DFU_SERVICE_UUID_16 = 'FE59';
export const DFU_SERVICE_UUID = '0000FE59-0000-1000-8000-00805F9B34FB';
export const BUTTONLESS_NO_BOND_CHAR_UUID = '8EC90003-F315-4F60-9FB8-838830DAEA50';

/** Bootloader default advertising name (boot sdk_config.h NRF_DFU_BLE_ADV_NAME). */
export const BOOTLOADER_ADV_NAME = 'OrangeProDfu';
/**
 * Prefix of the alternative advertising name the app asks the bootloader to use (iOS DFU lib).
 * Bootloader accepts 1..20 bytes (ble_dfu_unbonded.c NRF_DFU_ADV_NAME_MAX_LENGTH).
 */
export const ALT_DFU_NAME_PREFIX = 'OLDfu';

/** Nordic UART Service used for the factory version query. */
export const NUS_SERVICE_UUID = '6E400001-B5A3-F393-E0A9-E50E24DCCA9E';
export const NUS_RX_CHAR_UUID = '6E400002-B5A3-F393-E0A9-E50E24DCCA9E';
export const NUS_TX_CHAR_UUID = '6E400003-B5A3-F393-E0A9-E50E24DCCA9E';

/** Battery Service. */
export const BAS_SERVICE_UUID = '0000180F-0000-1000-8000-00805F9B34FB';
export const BATTERY_LEVEL_CHAR_UUID = '00002A19-0000-1000-8000-00805F9B34FB';

/** Device hardware must be exactly 1.1 (ACCEPTANCE §1.2). */
export const REQUIRED_DEVICE_HW = ver(1, 1);

/** Bootloader acceptance parameters (boot sdk_config.h / make_dfu_zip.py). */
export const BOOTLOADER_HW_VERSION = 52;
export const REQUIRED_SD_REQ = 0xb8;
export const BOOTLOADER_INACTIVITY_TIMEOUT_S = 120;

/** Battery thresholds (ACCEPTANCE §1.5): <=20 block, 21..40 warn. */
export const BATTERY_BLOCK_AT_OR_BELOW = 20;
export const BATTERY_WARN_AT_OR_BELOW = 40;

/**
 * xh5102 DFU public key, copied verbatim from
 * subg_to_ble/project/boot/src/public_key_xh5102.c `pk[64]`
 * (x then y, each 32 bytes little-endian, nrfutil format).
 */
export const XH5102_PUBLIC_KEY_HEX =
  'e4a529333e15347cc37c01b2abd37afe664fa205fe68cef542b29f0be848e9fb' +
  '368ae84c1da7306352dc1f7e34421e24ba0866b1b6a68979010d4747b5fb49cf';
