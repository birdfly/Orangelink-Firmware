/**
 * Map native Nordic DFU errors to user-facing failure kinds + localized messages (ACCEPTANCE §2.1–2.3).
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
import { Locale, getMessages } from './i18n';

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
  /** DFU was started on a device already in bootloader (recovery mode). */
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
  /** UI should offer "rescan recovery devices and continue". */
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

function categorizeIos(code: number, locale?: Locale): Category {
  const dm = getMessages(locale).dfuErrors;
  if (code >= 1 && code <= 6) return { t: 'rejected', reason: dm.legacyError(code) };
  if (code >= 12 && code <= 33) return { t: 'rejected', reason: dm.remoteReasons[code] ?? dm.genericRemoteError(code) };
  if ((code >= 91 && code <= 97) || code === 310) {
    return { t: 'buttonless', reason: dm.buttonlessReasons[code] ?? dm.genericRemoteError(code) };
  }
  if (code >= 9001 && code <= 9004) return { t: 'buttonless', reason: dm.genericRemoteError(code) };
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

function categorizeAndroid(code: number, errorType: number | undefined, locale?: Locale): Category {
  const dm = getMessages(locale).dfuErrors;
  if (errorType === 3) {
    const low = code & 0xff;
    switch (code & 0x0f00) {
      case A_REMOTE_SECURE_EXT:
        return categorizeIos(20 + low, locale);
      case A_REMOTE_SECURE:
        return categorizeIos(10 + low, locale);
      case A_REMOTE_BUTTONLESS:
        return categorizeIos(90 + low, locale);
      case A_REMOTE_LEGACY:
        return { t: 'rejected', reason: dm.legacyError(low) };
      default:
        return { t: 'rejected', reason: dm.genericRemoteHexError(code.toString(16)) };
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

export function classifyDfuError(err: NativeDfuError, ctx: DfuContext, locale?: Locale): DfuFailure {
  const dm = getMessages(locale).dfuErrors;
  const recoveryHint = dm.recoveryHint(T, BOOTLOADER_ADV_NAME, ALT_DFU_NAME_PREFIX);
  const cat =
    err.platform === 'ios' ? categorizeIos(err.code, locale) : categorizeAndroid(err.code, err.errorType, locale);
  switch (cat.t) {
    case 'rejected':
      return {
        kind: 'bootloader_rejected',
        title: dm.rejectedTitle,
        message: dm.rejectedMessage(cat.reason, T),
        canRetry: false,
        rescanRecovery: false,
      };
    case 'package':
      return {
        kind: 'package_error',
        title: dm.packageTitle,
        message: dm.packageMessage,
        canRetry: false,
        rescanRecovery: false,
      };
    case 'buttonless':
      return {
        kind: 'before_bootloader',
        title: dm.buttonlessTitle,
        message: dm.buttonlessMessage(cat.reason),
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
          title: btOff ? dm.btOffInterruptedTitle : dm.interruptedTitle,
          message: (btOff ? dm.btOffPrefix : '') + recoveryHint,
          canRetry: true,
          rescanRecovery: true,
          ...cause,
        };
      }
      const prefix = btOff ? dm.btOffBeforePrefix : dm.connectFailedPrefix;
      return {
        kind: 'before_bootloader',
        title: dm.beforeBootloaderTitle,
        message: prefix + dm.beforeBootloaderSuffix,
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

export function abortMessage(ctx: DfuContext, locale?: Locale): string {
  const dm = getMessages(locale).dfuErrors;
  if (inBootloader(ctx)) {
    return dm.abortInBootloader(dm.recoveryHint(T, BOOTLOADER_ADV_NAME, ALT_DFU_NAME_PREFIX));
  }
  return dm.abortBeforeBootloader;
}

/** Structured source kept in UI state so failure messages re-localize cleanly on live OS language switches. */
export type DfuFailureSource =
  | { type: 'native'; err: NativeDfuError; ctx: DfuContext; manualRecoveryHint?: boolean }
  | { type: 'revalidate_failed'; inRecovery: boolean }
  | { type: 'unexpected'; rawMessage: string };

export function resolveDfuFailure(source: DfuFailureSource, locale?: Locale): DfuFailure {
  const msg = getMessages(locale);
  switch (source.type) {
    case 'native': {
      const f = classifyDfuError(source.err, source.ctx, locale);
      if (source.manualRecoveryHint) {
        return { ...f, message: `${f.message}${msg.runtime.manualRecoveryHint}` };
      }
      return f;
    }
    case 'revalidate_failed':
      return {
        kind: 'package_error',
        title: msg.runtime.revalidateFailedTitle,
        message: source.inRecovery ? msg.runtime.revalidateFailedInRecovery : msg.runtime.revalidateFailedBefore,
        canRetry: false,
        rescanRecovery: source.inRecovery,
      };
    case 'unexpected':
      return {
        kind: 'transfer_interrupted',
        title: msg.upgradeScreen.unexpectedTitle,
        message: msg.upgradeScreen.unexpectedMessage(source.rawMessage),
        canRetry: true,
        rescanRecovery: true,
      };
  }
}
