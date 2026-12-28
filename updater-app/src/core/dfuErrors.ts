/**
 * Map native Nordic DFU errors to user-facing failure kinds + Chinese messages (ACCEPTANCE §2.1–2.3).
 *
 * Code sources (pinned library versions):
 *  - iOS NordicDFU 4.17.0: DFUServiceDelegate.swift `enum DFUError`
 *      legacy remote 1..6, secure remote 10+n (12..21), secure extended 20+n (22..33),
 *      buttonless 90+n (92..97), experimental buttonless 9000+n, file 101..104,
 *      connection 201..203, communication 301..310, internal 500.
 *  - Android dfu 2.11.0 (constants identical to 2.12.1, diffed): DfuProgressListener.onError(error, errorType) with masks stripped:
 *      errorType 3 (remote): ERROR_REMOTE_TYPE_LEGACY 0x0100 | n, SECURE 0x0200 | n,
 *                            SECURE_EXTENDED 0x0400 | n, SECURE_BUTTONLESS 0x0800 | n
 *      errorType 0 (other):  0x1000..0x100F (DfuBaseService.ERROR_*)
 *      errorType 1/2:        connection state / GATT status
 */
import { ALT_DFU_NAME_PREFIX, BOOTLOADER_ADV_NAME, BOOTLOADER_INACTIVITY_TIMEOUT_S } from './constants';

export type DfuStateName =
  | 'connecting'
  | 'starting'
  | 'enablingDfuMode'
  | 'uploading'
  | 'validating'
  | 'disconnecting'
  | 'completed'
  | 'aborted';

export interface NativeDfuError {
  platform: 'ios' | 'android';
  /** iOS: DFUError raw value. Android: `error` from DfuProgressListener.onError (masks already stripped). */
  code: number;
  /** Android only: DfuBaseService.ERROR_TYPE_* (0 other, 1 comm-state, 2 comm, 3 remote). */
  errorType?: number;
  message?: string;
}

export interface DfuContext {
  /** DFU was started on a device already in bootloader (待恢复). */
  startedInRecovery: boolean;
  /** States reported so far in this attempt (in order). */
  statesSeen: readonly DfuStateName[];
}

export type DfuFailureKind = 'before_bootloader' | 'transfer_interrupted' | 'bootloader_rejected' | 'package_error';

export interface DfuFailure {
  kind: DfuFailureKind;
  title: string;
  message: string;
  /** Manual retry makes sense. */
  canRetry: boolean;
  /** UI should offer "rescan 待恢复 devices and continue". */
  rescanRecovery: boolean;
  /** Extra cause for policy decisions. */
  cause?: 'bluetooth_off';
}

type Category =
  | { t: 'rejected'; reason: string }
  | { t: 'buttonless'; reason: string }
  | { t: 'package' }
  | { t: 'bt_off' }
  | { t: 'comm' };

/** Reasons keyed by the iOS DFUError raw value (Android remote codes are mapped onto the same numbers). */
const REMOTE_REASONS: Record<number, string> = {
  12: '设备不支持该命令',
  13: '参数无效',
  14: '设备资源不足',
  15: 'init 包被拒绝（签名校验失败或数据无效）',
  16: '签名不匹配',
  17: '不支持的固件类型',
  18: '操作不被允许',
  20: '设备端操作失败',
  21: '设备返回扩展错误',
  22: '命令格式错误',
  23: '未知命令',
  24: 'init 包无效',
  25: '固件版本校验失败（fw_version）',
  26: '硬件版本不匹配（hw_version）',
  27: 'SoftDevice 版本不匹配（sd_req）',
  28: '升级包缺少签名',
  29: '哈希类型错误',
  30: '固件哈希校验失败',
  31: '签名类型错误',
  32: '固件写入后的哈希校验失败（数据可能在传输中损坏）',
  33: '设备存储空间不足',
};

const BUTTONLESS_REASONS: Record<number, string> = {
  92: '设备不支持进入升级模式的命令',
  94: '设备进入升级模式失败',
  95: '升级模式广播名无效',
  96: '设备忙',
  97: '设备要求绑定',
  310: '升级模式广播名无效',
};

function categorizeIos(code: number): Category {
  if (code >= 1 && code <= 6) return { t: 'rejected', reason: `设备返回 Legacy DFU 错误（${code}）` };
  if (code >= 12 && code <= 33) return { t: 'rejected', reason: REMOTE_REASONS[code] ?? `设备返回错误（${code}）` };
  if ((code >= 91 && code <= 97) || code === 310) {
    return { t: 'buttonless', reason: BUTTONLESS_REASONS[code] ?? `设备返回错误（${code}）` };
  }
  if (code >= 9001 && code <= 9004) return { t: 'buttonless', reason: `设备返回错误（${code}）` };
  if (code >= 101 && code <= 104) return { t: 'package' };
  if (code === 203) return { t: 'bt_off' };
  return { t: 'comm' };
}

const A_REMOTE_LEGACY = 0x0100;
const A_REMOTE_SECURE = 0x0200;
const A_REMOTE_SECURE_EXT = 0x0400;
const A_REMOTE_BUTTONLESS = 0x0800;
const A_PACKAGE_ERRORS = new Set([0x1001, 0x1002, 0x1003, 0x1004, 0x1009, 0x100b, 0x100c]);
const A_BLUETOOTH_DISABLED = 0x100a;

function categorizeAndroid(code: number, errorType: number | undefined): Category {
  if (errorType === 3) {
    const low = code & 0xff;
    switch (code & 0x0f00) {
      case A_REMOTE_SECURE_EXT:
        return categorizeIos(20 + low);
      case A_REMOTE_SECURE:
        return categorizeIos(10 + low);
      case A_REMOTE_BUTTONLESS:
        return categorizeIos(90 + low);
      case A_REMOTE_LEGACY:
        return { t: 'rejected', reason: `设备返回 Legacy DFU 错误（${low}）` };
      default:
        return { t: 'rejected', reason: `设备返回错误（0x${code.toString(16)}）` };
    }
  }
  if (errorType === 0 || errorType === undefined) {
    if (A_PACKAGE_ERRORS.has(code)) return { t: 'package' };
    if (code === A_BLUETOOTH_DISABLED) return { t: 'bt_off' };
  }
  return { t: 'comm' };
}

function inBootloader(ctx: DfuContext): boolean {
  return (
    ctx.startedInRecovery ||
    ctx.statesSeen.some((s) => s === 'enablingDfuMode' || s === 'uploading' || s === 'validating')
  );
}

const T = BOOTLOADER_INACTIVITY_TIMEOUT_S;
const RECOVERY_HINT =
  `设备现在可能处于“待恢复”状态（广播名 ${BOOTLOADER_ADV_NAME} 或 ${ALT_DFU_NAME_PREFIX}…）。` +
  `请重新扫描，在“待恢复”列表中选中它继续刷写。约 ${T} 秒无操作后设备会自动回到旧固件；` +
  '如果扫描不到待恢复设备，说明设备仍在运行旧固件，可以直接重试。';

export function classifyDfuError(err: NativeDfuError, ctx: DfuContext): DfuFailure {
  const cat = err.platform === 'ios' ? categorizeIos(err.code) : categorizeAndroid(err.code, err.errorType);
  switch (cat.t) {
    case 'rejected':
      return {
        kind: 'bootloader_rejected',
        title: '设备拒绝了该升级包',
        message:
          `原因：${cat.reason}。不会自动重试，请确认升级包是否适用于本设备。` +
          `设备会在约 ${T} 秒无操作后自动回到旧固件。`,
        canRetry: false,
        rescanRecovery: false,
      };
    case 'package':
      return {
        kind: 'package_error',
        title: '升级包无法使用',
        message: '升级库无法读取所选升级包文件，请重新选择升级包。设备未被改动。',
        canRetry: false,
        rescanRecovery: false,
      };
    case 'buttonless':
      return {
        kind: 'before_bootloader',
        title: '未能进入升级模式',
        message: `设备没有进入升级模式（${cat.reason}），仍在运行旧固件，可以直接重试。`,
        canRetry: true,
        rescanRecovery: false,
      };
    case 'bt_off':
    case 'comm': {
      const btOff = cat.t === 'bt_off';
      const cause = btOff ? ({ cause: 'bluetooth_off' } as const) : {};
      if (inBootloader(ctx)) {
        return {
          kind: 'transfer_interrupted',
          title: btOff ? '蓝牙已关闭，传输中断' : '传输中断',
          message: (btOff ? '手机蓝牙已关闭，请立即打开蓝牙。' : '') + RECOVERY_HINT,
          canRetry: true,
          rescanRecovery: true,
          ...cause,
        };
      }
      const bt = btOff ? '手机蓝牙已关闭，请先打开蓝牙。' : '';
      return {
        kind: 'before_bootloader',
        title: '升级未开始',
        message:
          (bt || '连接设备失败。') +
          '设备仍在运行旧固件，可以直接重试；请确认 AAPS / Loop 等 App 没有连着设备，且设备靠近手机。',
        canRetry: true,
        rescanRecovery: false,
        ...cause,
      };
    }
  }
}

export const MAX_APP_LEVEL_RETRIES = 3;

/**
 * Whether the app itself should automatically retry (rescan recovery device + restart DFU).
 * Android: DfuServiceInitiator.setNumberOfRetries(3) already retried inside the Nordic service.
 * iOS: NordicDFU has no retry counter, so the app retries transfer interruptions up to 3 times.
 */
export function shouldAutoRetry(
  platform: 'ios' | 'android',
  failure: Pick<DfuFailure, 'kind' | 'cause'>,
  attemptsSoFar: number,
): boolean {
  return (
    platform === 'ios' &&
    failure.kind === 'transfer_interrupted' &&
    failure.cause !== 'bluetooth_off' && // retrying cannot work until the user turns Bluetooth back on
    attemptsSoFar < MAX_APP_LEVEL_RETRIES
  );
}

export function abortMessage(ctx: DfuContext): string {
  if (inBootloader(ctx)) {
    return `已取消。${RECOVERY_HINT}`;
  }
  return '已取消，设备仍在运行旧固件。';
}
