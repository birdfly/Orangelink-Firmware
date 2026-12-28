/** Firmware / hardware version as reported by the device (major.minor). Pure TS, no RN imports. */
import { Locale, getMessages } from './i18n';

export interface Version {
  readonly major: number;
  readonly minor: number;
}

export function ver(major: number, minor: number): Version {
  return { major, minor };
}

/** Numeric compare: 3.10 > 3.4. Returns <0, 0, >0. */
export function compareVersion(a: Version, b: Version): number {
  if (a.major !== b.major) return a.major - b.major;
  return a.minor - b.minor;
}

export function versionEquals(a: Version, b: Version): boolean {
  return compareVersion(a, b) === 0;
}

export function formatVersion(v: Version | null | undefined, locale?: Locale): string {
  if (!v) return getMessages(locale).common.unknown;
  return `${v.major}.${v.minor}`;
}
