/// <reference types="jest" />
/// <reference types="node" />
/**
 * Round 1 (P0): never flash or verify a device other than the intended one.
 * Address relation from firmware source: subg_to_ble/nrfSDK/components/libraries/bootloader/ble_dfu/nrf_dfu_ble.c
 * gap_address_change(): `addr.addr[0] += 1;` (addr[0] = least-significant octet = last octet of the
 * Android MAC string; uint8 arithmetic → wraps 0xFF→0x00 with NO carry into addr[1]).
 * Nordic Android BootloaderScannerFactory.getIncrementedAddress does the same (last octet, & 0xFF).
 */
import {
  appMacFromBootloaderMac,
  bootloaderMacFromAppMac,
  Candidate,
  planPostCheckTarget,
  recoveryRetryCriteria,
  selectDevice,
} from '../deviceMatch';
import { setLocale } from '../i18n';

beforeEach(() => {
  setLocale('zh');
});

const n = (id: string, name = 'OrangePro'): Candidate => ({ id, name, kind: 'normal' });
const r = (id: string, name = 'OrangeProDfu'): Candidate => ({ id, name, kind: 'recovery' });

describe('selectDevice: no silent fallback', () => {
  it('preferId given but absent → null even if exactly one other device is around', () => {
    expect(selectDevice([n('B')], { preferId: 'A' })).toBeNull();
  });
  it('preferName given but absent → null even if exactly one other device is around', () => {
    expect(selectDevice([r('X', 'OrangeProDfu')], { preferName: 'OLDfu1A2B' })).toBeNull();
  });
  it('preferId given and present → that device', () => {
    expect(selectDevice([n('B'), n('A')], { preferId: 'A' })?.id).toBe('A');
  });
  it('preferName given and present → that device', () => {
    expect(selectDevice([r('X', 'OrangeProDfu'), r('Y', 'OLDfu1A2B')], { preferName: 'OLDfu1A2B' })?.id).toBe('Y');
  });
  it('preferId/preferName given → allowSingleFallback is ignored', () => {
    expect(selectDevice([n('B')], { preferId: 'A', allowSingleFallback: true })).toBeNull();
  });
  it('no criteria → single fallback only when explicitly allowed', () => {
    expect(selectDevice([n('B')], {})).toBeNull();
    expect(selectDevice([n('B')], { allowSingleFallback: true })?.id).toBe('B');
    expect(selectDevice([n('B'), n('C')], { allowSingleFallback: true })).toBeNull();
  });
});

describe('Android MAC relation (nrf_dfu_ble.c: addr[0] += 1, uint8 wrap, no carry)', () => {
  it.each([
    ['C0:11:22:33:44:56', 'C0:11:22:33:44:55'],
    ['c0:11:22:33:44:0a', 'C0:11:22:33:44:09'],
    ['C0:11:22:33:44:00', 'C0:11:22:33:44:FF'], // wrap, upper octets unchanged
  ])('bootloader %s → app %s', (boot, app) => {
    expect(appMacFromBootloaderMac(boot)).toBe(app);
  });
  it.each([
    ['C0:11:22:33:44:55', 'C0:11:22:33:44:56'],
    ['C0:11:22:33:44:FF', 'C0:11:22:33:44:00'],
  ])('app %s → bootloader %s', (app, boot) => {
    expect(bootloaderMacFromAppMac(app)).toBe(boot);
  });
  it.each(['', 'not-a-mac', '6E400001-B5A3-F393-E0A9-E50E24DCCA9E', 'C0:11:22:33:44'])('%p → null', (bad) => {
    expect(appMacFromBootloaderMac(bad)).toBeNull();
    expect(bootloaderMacFromAppMac(bad)).toBeNull();
  });
});

describe('recoveryRetryCriteria', () => {
  it('started in recovery → only the same id, never an alt name', () => {
    expect(recoveryRetryCriteria({ platform: 'ios', startedInRecovery: true, targetId: 'BOOT-ID', altName: 'OLDfu1234' })).toEqual({
      preferId: 'BOOT-ID',
    });
  });
  it('iOS normal start → exact alt name only', () => {
    expect(recoveryRetryCriteria({ platform: 'ios', startedInRecovery: false, targetId: 'APP-UUID', altName: 'OLDfu1234' })).toEqual({
      preferName: 'OLDfu1234',
    });
  });
  it('iOS normal start without alt name → cannot match safely', () => {
    expect(recoveryRetryCriteria({ platform: 'ios', startedInRecovery: false, targetId: 'APP-UUID' })).toBeNull();
  });
  it('Android normal start → bootloader MAC (+1 on last octet)', () => {
    expect(recoveryRetryCriteria({ platform: 'android', startedInRecovery: false, targetId: 'C0:11:22:33:44:55' })).toEqual({
      preferId: 'C0:11:22:33:44:56',
    });
  });
  it('never allows single-device fallback', () => {
    for (const c of [
      recoveryRetryCriteria({ platform: 'ios', startedInRecovery: true, targetId: 'X' }),
      recoveryRetryCriteria({ platform: 'ios', startedInRecovery: false, targetId: 'X', altName: 'OLDfu0001' }),
      recoveryRetryCriteria({ platform: 'android', startedInRecovery: false, targetId: 'C0:11:22:33:44:55' }),
    ]) {
      expect(c?.allowSingleFallback).toBeFalsy();
    }
  });
});

describe('planPostCheckTarget', () => {
  it('normal start: target present → read exactly that id', () => {
    expect(planPostCheckTarget({ platform: 'ios', startedMode: 'normal', targetId: 'A', found: [n('B'), n('A')] })).toEqual({
      action: 'read',
      deviceId: 'A',
    });
  });
  it('normal start: another OrangeLink (maybe already 3.4) nearby but not the target → unverified, never read it', () => {
    const p = planPostCheckTarget({ platform: 'ios', startedMode: 'normal', targetId: 'A', found: [n('B')] });
    expect(p.action).toBe('unverified');
  });
  it('Android recovery start: reads only the app MAC derived from the bootloader MAC', () => {
    expect(
      planPostCheckTarget({
        platform: 'android',
        startedMode: 'recovery',
        targetId: 'C0:11:22:33:44:56',
        found: [n('D0:00:00:00:00:01'), n('C0:11:22:33:44:55')],
      }),
    ).toEqual({ action: 'read', deviceId: 'C0:11:22:33:44:55' });
  });
  it('Android recovery start: only another device nearby → unverified', () => {
    const p = planPostCheckTarget({
      platform: 'android',
      startedMode: 'recovery',
      targetId: 'C0:11:22:33:44:56',
      found: [n('D0:00:00:00:00:01')],
    });
    expect(p.action).toBe('unverified');
  });
  it('iOS recovery start: exactly one normal device → requires user confirmation (not auto-read as exact)', () => {
    const p = planPostCheckTarget({ platform: 'ios', startedMode: 'recovery', targetId: 'BOOT', found: [n('B', 'Kitchen')] });
    expect(p).toEqual({ action: 'confirm', device: n('B', 'Kitchen') });
  });
  it('iOS recovery start: zero or several normal devices → unverified', () => {
    expect(planPostCheckTarget({ platform: 'ios', startedMode: 'recovery', targetId: 'BOOT', found: [] }).action).toBe('unverified');
    expect(
      planPostCheckTarget({ platform: 'ios', startedMode: 'recovery', targetId: 'BOOT', found: [n('B'), n('C')] }).action,
    ).toBe('unverified');
  });
  it('unverified reasons are Chinese', () => {
    const p = planPostCheckTarget({ platform: 'ios', startedMode: 'normal', targetId: 'A', found: [] });
    expect(p.action === 'unverified' && p.reason).toMatch(/[\u4e00-\u9fa5]/);
  });
});
