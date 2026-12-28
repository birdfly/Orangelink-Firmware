/**
 * Post-upgrade verification — ACCEPTANCE §1.7, §2.6, §1.6 (unknown-version packages).
 * Never claims success unless the read-back proves it.
 */
import { Version, formatVersion, versionEquals } from './version';
import { REQUIRED_DEVICE_HW } from './constants';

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

export function evaluatePostCheck(input: PostCheckInput): PostCheckResult {
  const f = formatVersion;
  const { readback, pkgVersion } = input;
  if (!readback) {
    return {
      status: 'unverified',
      passed: false,
      title: '传输已完成，未能复核',
      detail:
        '没能重新连上设备读取版本。设备可能仍在重启，或正被 AAPS / Loop 等 App 连接。请稍后点“重新复核”，不要据此认为升级已成功。',
      canRecheck: true,
    };
  }
  if (!versionEquals(readback.hw, REQUIRED_DEVICE_HW)) {
    return {
      status: 'mismatch',
      passed: false,
      title: '复核未通过',
      detail: `读到的硬件版本为 ${f(readback.hw)}，不是 ${f(REQUIRED_DEVICE_HW)}（固件 ${f(readback.fw)}）`,
      canRecheck: true,
    };
  }
  if (pkgVersion && !versionEquals(readback.fw, pkgVersion)) {
    return {
      status: 'mismatch',
      passed: false,
      title: '复核未通过',
      detail: `设备当前固件为 ${f(readback.fw)}，与升级包版本 ${f(pkgVersion)} 不一致`,
      canRecheck: true,
    };
  }
  if (input.identity === 'unconfirmed') {
    return {
      status: 'needs_confirmation',
      passed: false,
      title: '请确认这是刚升级的设备',
      detail: `附近只找到 1 台 OrangeLink（固件 ${f(readback.fw)}，硬件 ${f(readback.hw)}），但无法自动确认它就是刚升级的那台。请核对名称后确认。`,
      canRecheck: true,
    };
  }
  if (!pkgVersion) {
    return {
      status: 'online_unknown_version',
      passed: true,
      title: '设备已重新上线',
      detail: `当前固件 ${f(readback.fw)}，硬件 ${f(readback.hw)}。升级包版本未知，无法比对版本是否一致。`,
      canRecheck: true,
    };
  }
  return {
    status: 'success',
    passed: true,
    title: '升级成功',
    detail: `设备固件已是 ${f(readback.fw)}，硬件 ${f(readback.hw)}`,
    canRecheck: false,
  };
}
