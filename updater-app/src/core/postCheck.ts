/**
 * Post-upgrade verification — ACCEPTANCE §1.7, §2.6, §1.6 (unknown-version packages).
 * Never claims success unless the read-back proves it.
 */
import { Version, formatVersion, versionEquals } from './version';
import { REQUIRED_DEVICE_HW } from './constants';
import { Locale, getMessages } from './i18n';

export interface PostCheckInput {
  /** Version of the flashed package; null = unknown (custom zip without parseable name). */
  pkgVersion: Version | null;
  /** What was read back after the device came back online; null = could not read. */
  readback: { fw: Version; hw: Version } | null;
  /**
   * How sure we are that `readback` came from the device that was just flashed:
   *  exact = matched by id/MAC; user_confirmed = user confirmed the single nearby device;
   *  unconfirmed = single nearby device, not yet confirmed (iOS recovery path).
   */
  identity: 'exact' | 'user_confirmed' | 'unconfirmed';
}

export type PostCheckStatus = 'success' | 'online_unknown_version' | 'mismatch' | 'unverified' | 'needs_confirmation';

export interface PostCheckResult {
  status: PostCheckStatus;
  /** Only 'success' and 'online_unknown_version' pass. */
  passed: boolean;
  title: string;
  detail: string;
  canRecheck: boolean;
}

export function evaluatePostCheck(input: PostCheckInput, locale?: Locale): PostCheckResult {
  const pm = getMessages(locale).postCheck;
  const f = (v: Version | null | undefined) => formatVersion(v, locale);
  const { readback, pkgVersion } = input;
  if (!readback) {
    return {
      status: 'unverified',
      passed: false,
      title: pm.unverifiedTitle,
      detail: pm.unverifiedDetail,
      canRecheck: true,
    };
  }
  if (!versionEquals(readback.hw, REQUIRED_DEVICE_HW)) {
    return {
      status: 'mismatch',
      passed: false,
      title: pm.mismatchTitle,
      detail: pm.hwMismatchDetail(f(readback.hw), f(REQUIRED_DEVICE_HW), f(readback.fw)),
      canRecheck: true,
    };
  }
  if (pkgVersion && !versionEquals(readback.fw, pkgVersion)) {
    return {
      status: 'mismatch',
      passed: false,
      title: pm.mismatchTitle,
      detail: pm.fwMismatchDetail(f(readback.fw), f(pkgVersion)),
      canRecheck: true,
    };
  }
  if (input.identity === 'unconfirmed') {
    return {
      status: 'needs_confirmation',
      passed: false,
      title: pm.needsConfirmationTitle,
      detail: pm.needsConfirmationDetail(f(readback.fw), f(readback.hw)),
      canRecheck: true,
    };
  }
  if (!pkgVersion) {
    return {
      status: 'online_unknown_version',
      passed: true,
      title: pm.onlineUnknownVersionTitle,
      detail: pm.onlineUnknownVersionDetail(f(readback.fw), f(readback.hw)),
      canRecheck: true,
    };
  }
  return {
    status: 'success',
    passed: true,
    title: pm.successTitle,
    detail: pm.successDetail(f(readback.fw), f(readback.hw)),
    canRecheck: false,
  };
}
