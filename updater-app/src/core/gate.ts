/**
 * Upgrade gate — ACCEPTANCE §1.2, §1.3, §1.5, §1.6 + recovery path.
 * Decision: any 'block' issue → block; else any 'warn' → warn (allowed); else allow.
 */
import { Version, compareVersion, formatVersion, versionEquals } from './version';
import { BATTERY_BLOCK_AT_OR_BELOW, BATTERY_WARN_AT_OR_BELOW, REQUIRED_DEVICE_HW } from './constants';
import { LATEST_FIRMWARE_VERSION } from './bundledFirmware';
import { Locale, getMessages } from './i18n';

export interface GateChecklist {
  rileyLinkDisconnected: boolean;
  noActiveBolus: boolean;
  nearbyAndPhoneCharged: boolean;
}

export interface GateInput {
  /** 'recovery' = device found in bootloader (recovery mode); version/battery cannot be read. */
  mode: 'normal' | 'recovery';
  device: { fw: Version; hw: Version; batteryPercent: number | null } | null;
  /** version/hw null = unknown (file name not parseable). */
  pkg: { verified: boolean; version: Version | null; hw: Version | null } | null;
  checklist: GateChecklist;
  /** User confirmed the second "re-flash same version" prompt. */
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
  /** Localized, user-facing. */
  message: string;
}

export interface GateResult {
  decision: 'allow' | 'warn' | 'block';
  canStart: boolean;
  issues: GateIssue[];
  /** True when the second confirmation for re-flashing the same version is still missing. */
  needsReflashConfirm: boolean;
}

export function getChecklistLabels(locale?: Locale): Record<keyof GateChecklist, string> {
  return getMessages(locale).checklist;
}

export const CHECKLIST_LABELS: Record<keyof GateChecklist, string> = {
  get rileyLinkDisconnected() {
    return getMessages().checklist.rileyLinkDisconnected;
  },
  get noActiveBolus() {
    return getMessages().checklist.noActiveBolus;
  },
  get nearbyAndPhoneCharged() {
    return getMessages().checklist.nearbyAndPhoneCharged;
  },
};

export function evaluateGate(input: GateInput, locale?: Locale): GateResult {
  const m = getMessages(locale).gate;
  const issues: GateIssue[] = [];
  const block = (code: GateIssueCode, message: string) => issues.push({ code, severity: 'block', message });
  const warn = (code: GateIssueCode, message: string) => issues.push({ code, severity: 'warn', message });
  let needsReflashConfirm = false;
  const { pkg, device, checklist } = input;
  const f = (v: Version | null | undefined) => formatVersion(v, locale);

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
  if (!pkg) block('NO_PACKAGE', m.noPackage);
  else if (!pkg.verified) block('PACKAGE_NOT_VERIFIED', m.packageNotVerified);

  // §1.3 checklist
  if (!(checklist.rileyLinkDisconnected && checklist.noActiveBolus && checklist.nearbyAndPhoneCharged)) {
    block('CHECKLIST_INCOMPLETE', m.checklistIncomplete);
  }

  if (input.mode === 'recovery') {
    warn('RECOVERY_MODE', m.recoveryMode);
    if (pkg?.hw && !versionEquals(pkg.hw, REQUIRED_DEVICE_HW)) {
      block('PACKAGE_HW_MISMATCH', m.recoveryHwMismatch(f(pkg.hw), f(REQUIRED_DEVICE_HW)));
    }
    if (pkg && !pkg.version) warn('UNKNOWN_PACKAGE_VERSION', m.unknownVersion);
    return finish();
  }

  if (!device) {
    block('DEVICE_INFO_MISSING', m.deviceInfoMissing);
    return finish();
  }

  // §1.2 HW exactly 1.1
  if (!versionEquals(device.hw, REQUIRED_DEVICE_HW)) {
    block('HW_UNSUPPORTED', m.hwUnsupported(f(device.hw), f(REQUIRED_DEVICE_HW)));
  }

  // §1.5 battery
  const bat = device.batteryPercent;
  if (bat === null || !Number.isFinite(bat)) {
    block('BATTERY_UNKNOWN', m.batteryUnknown);
  } else if (bat <= BATTERY_BLOCK_AT_OR_BELOW) {
    block('BATTERY_CRITICAL', m.batteryCritical(bat, BATTERY_BLOCK_AT_OR_BELOW));
  } else if (bat <= BATTERY_WARN_AT_OR_BELOW) {
    warn('BATTERY_LOW', m.batteryLow(bat));
  }

  // §1.6 package vs device
  if (pkg) {
    if (pkg.hw && !versionEquals(pkg.hw, device.hw)) {
      block('PACKAGE_HW_MISMATCH', m.packageHwMismatch(f(pkg.hw), f(device.hw)));
    }
    if (!pkg.version) {
      warn('UNKNOWN_PACKAGE_VERSION', m.unknownVersion);
    } else {
      const cmp = compareVersion(pkg.version, device.fw);
      if (cmp === 0) {
        const latest = compareVersion(device.fw, LATEST_FIRMWARE_VERSION) >= 0 ? m.latestTag : '';
        if (input.reflashConfirmed) {
          warn('SAME_VERSION', m.sameVersionConfirmed(f(device.fw), latest));
        } else {
          needsReflashConfirm = true;
          block('SAME_VERSION', m.sameVersionNeedsConfirm(f(device.fw), latest));
        }
      } else if (cmp < 0) {
        warn('DOWNGRADE', m.downgrade(f(pkg.version), f(device.fw)));
      }
    }
  }
  return finish();
}
