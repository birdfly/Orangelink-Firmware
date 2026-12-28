/**
 * Upgrade gate — ACCEPTANCE §1.2, §1.3, §1.5, §1.6 + recovery path.
 * Decision: any 'block' issue → block; else any 'warn' → warn (allowed); else allow.
 */
import { Version, compareVersion, formatVersion, versionEquals } from './version';
import { BATTERY_BLOCK_AT_OR_BELOW, BATTERY_WARN_AT_OR_BELOW, REQUIRED_DEVICE_HW } from './constants';
import { LATEST_FIRMWARE_VERSION } from './bundledFirmware';

export interface GateChecklist {
  /** 已在 AAPS/Loop/Trio/iAPS 中断开 RileyLink */
  rileyLinkDisconnected: boolean;
  /** 当前没有进行中的大剂量 */
  noActiveBolus: boolean;
  /** 设备在手机 1 米内且手机电量 > 20% */
  nearbyAndPhoneCharged: boolean;
}

export interface GateInput {
  /** 'recovery' = device found in bootloader (待恢复); version/battery cannot be read. */
  mode: 'normal' | 'recovery';
  device: { fw: Version; hw: Version; batteryPercent: number | null } | null;
  /** version/hw null = unknown (file name not parseable). */
  pkg: { verified: boolean; version: Version | null; hw: Version | null } | null;
  checklist: GateChecklist;
  /** User confirmed the second "重刷同版本" prompt. */
  reflashConfirmed: boolean;
}

export type GateIssueCode =
  | 'NO_PACKAGE'
  | 'PACKAGE_NOT_VERIFIED'
  | 'DEVICE_INFO_MISSING'
  | 'HW_UNSUPPORTED'
  | 'BATTERY_UNKNOWN'
  | 'BATTERY_CRITICAL'
  | 'BATTERY_LOW'
  | 'PACKAGE_HW_MISMATCH'
  | 'SAME_VERSION'
  | 'DOWNGRADE'
  | 'UNKNOWN_PACKAGE_VERSION'
  | 'CHECKLIST_INCOMPLETE'
  | 'RECOVERY_MODE';

export interface GateIssue {
  code: GateIssueCode;
  severity: 'block' | 'warn';
  /** Chinese, user-facing. */
  message: string;
}

export interface GateResult {
  decision: 'allow' | 'warn' | 'block';
  canStart: boolean;
  issues: GateIssue[];
  /** True when the second confirmation for re-flashing the same version is still missing. */
  needsReflashConfirm: boolean;
}

export const CHECKLIST_LABELS: Record<keyof GateChecklist, string> = {
  rileyLinkDisconnected: '已在 AAPS / Loop / Trio / iAPS 中断开 RileyLink',
  noActiveBolus: '当前没有进行中的大剂量',
  nearbyAndPhoneCharged: '设备在手机 1 米内，且手机电量 > 20%',
};

export function evaluateGate(input: GateInput): GateResult {
  const issues: GateIssue[] = [];
  const block = (code: GateIssueCode, message: string) => issues.push({ code, severity: 'block', message });
  const warn = (code: GateIssueCode, message: string) => issues.push({ code, severity: 'warn', message });
  let needsReflashConfirm = false;
  const { pkg, device, checklist } = input;
  const f = formatVersion;

  const finish = (): GateResult => {
    const hasBlock = issues.some((i) => i.severity === 'block');
    const hasWarn = issues.some((i) => i.severity === 'warn');
    return {
      decision: hasBlock ? 'block' : hasWarn ? 'warn' : 'allow',
      canStart: !hasBlock,
      issues,
      needsReflashConfirm,
    };
  };

  // §1.4 package
  if (!pkg) block('NO_PACKAGE', '尚未选择升级包');
  else if (!pkg.verified) block('PACKAGE_NOT_VERIFIED', '升级包未通过本地校验，不能升级');

  // §1.3 checklist
  if (!(checklist.rileyLinkDisconnected && checklist.noActiveBolus && checklist.nearbyAndPhoneCharged)) {
    block('CHECKLIST_INCOMPLETE', '请先完成升级前的 3 项确认');
  }

  if (input.mode === 'recovery') {
    warn('RECOVERY_MODE', '设备处于“待恢复”（bootloader）状态，无法读取版本和电量，将直接刷写所选升级包');
    if (pkg?.hw && !versionEquals(pkg.hw, REQUIRED_DEVICE_HW)) {
      block('PACKAGE_HW_MISMATCH', `升级包适用于硬件 ${f(pkg.hw)}，本设备需要硬件 ${f(REQUIRED_DEVICE_HW)} 的升级包`);
    }
    if (pkg && !pkg.version) warn('UNKNOWN_PACKAGE_VERSION', UNKNOWN_VERSION_MESSAGE);
    return finish();
  }

  if (!device) {
    block('DEVICE_INFO_MISSING', '尚未读取到设备版本和电量，请重新连接设备');
    return finish();
  }

  // §1.2 HW exactly 1.1
  if (!versionEquals(device.hw, REQUIRED_DEVICE_HW)) {
    block('HW_UNSUPPORTED', `设备硬件版本为 ${f(device.hw)}，本工具只支持硬件 ${f(REQUIRED_DEVICE_HW)}`);
  }

  // §1.5 battery
  const bat = device.batteryPercent;
  if (bat === null || !Number.isFinite(bat)) {
    block('BATTERY_UNKNOWN', '无法读取设备电量，为安全起见不允许升级');
  } else if (bat <= BATTERY_BLOCK_AT_OR_BELOW) {
    block('BATTERY_CRITICAL', `设备电量 ${bat}%（≤ ${BATTERY_BLOCK_AT_OR_BELOW}%），请先充电再升级`);
  } else if (bat <= BATTERY_WARN_AT_OR_BELOW) {
    warn('BATTERY_LOW', `设备电量 ${bat}%，偏低；建议充电后再升级，继续时请让设备紧靠手机`);
  }

  // §1.6 package vs device
  if (pkg) {
    if (pkg.hw && !versionEquals(pkg.hw, device.hw)) {
      block('PACKAGE_HW_MISMATCH', `升级包适用于硬件 ${f(pkg.hw)}，与设备硬件 ${f(device.hw)} 不一致`);
    }
    if (!pkg.version) {
      warn('UNKNOWN_PACKAGE_VERSION', UNKNOWN_VERSION_MESSAGE);
    } else {
      const cmp = compareVersion(pkg.version, device.fw);
      if (cmp === 0) {
        const latest = compareVersion(device.fw, LATEST_FIRMWARE_VERSION) >= 0 ? '（已是最新）' : '';
        if (input.reflashConfirmed) {
          warn('SAME_VERSION', `设备已是 ${f(device.fw)}${latest}，将按你的确认重刷相同版本`);
        } else {
          needsReflashConfirm = true;
          block('SAME_VERSION', `设备已是 ${f(device.fw)}${latest}，如需重刷请再次确认`);
        }
      } else if (cmp < 0) {
        warn('DOWNGRADE', `升级包版本 ${f(pkg.version)} 低于设备当前版本 ${f(device.fw)}，这是降级操作`);
      }
    }
  }
  return finish();
}

const UNKNOWN_VERSION_MESSAGE =
  '无法从文件名识别升级包版本（未知版本）；升级后只能确认设备重新上线且硬件仍为 1.1，无法比对版本';
