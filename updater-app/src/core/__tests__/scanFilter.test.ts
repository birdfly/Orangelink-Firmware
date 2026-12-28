/// <reference types="jest" />
/// <reference types="node" />
/** Expectations from ACCEPTANCE §1.1 and the verified device facts. */
import { classifyAdvertisement, mergeAdvertisement, normalizeUuid } from '../scanFilter';

const IPS_UPPER = '0235733B-99C5-4197-B856-69219C2A3845';
const IPS_LOWER = IPS_UPPER.toLowerCase();
const ALT = { altDfuNamePrefix: 'OLDfu' };

describe('normal OrangeLink = advertises IPS service, any name', () => {
  it.each([
    [{ name: 'OrangePro', serviceUUIDs: [IPS_UPPER] }],
    [{ name: 'My Pump Link', serviceUUIDs: [IPS_LOWER] }],
    [{ name: null, localName: null, serviceUUIDs: [IPS_LOWER] }],
    [{ name: 'OrangePro', serviceUUIDs: [IPS_UPPER, 'FE59'] }],
  ])('%j → normal', (adv) => {
    expect(classifyAdvertisement(adv, ALT)).toBe('normal');
  });
});

describe('recovery (待恢复)', () => {
  it.each([
    [{ name: 'OrangeProDfu' }],
    [{ name: null, localName: 'OrangeProDfu' }],
    [{ name: 'OrangeProDfu', serviceUUIDs: ['FE59'] }],
    [{ serviceUUIDs: ['FE59'] }],
    [{ serviceUUIDs: ['fe59'] }],
    [{ serviceUUIDs: ['0000fe59-0000-1000-8000-00805f9b34fb'] }],
    [{ name: 'OLDfu3A7', serviceUUIDs: [] }],
    [{ localName: 'OLDfuX', serviceUUIDs: ['0000FE59-0000-1000-8000-00805F9B34FB'] }],
  ])('%j → recovery', (adv) => {
    expect(classifyAdvertisement(adv, ALT)).toBe('recovery');
  });
});

describe('ignore everything else', () => {
  it.each([
    [{ name: 'OrangePro', serviceUUIDs: [] }], // name alone is not enough (must advertise IPS)
    [{ name: 'OrangePro' }],
    [{ name: 'Heart Rate', serviceUUIDs: ['180D'] }],
    [{ name: null, serviceUUIDs: null }],
    [{ serviceUUIDs: ['FE59', '180D'] }], // FE59 plus other services is not "FE59 only"
    [{ name: 'OrangeProDfuX' }],
  ])('%j → ignore', (adv) => {
    expect(classifyAdvertisement(adv, ALT)).toBe('ignore');
  });
  it('alt-name prefix is only honoured when configured', () => {
    expect(classifyAdvertisement({ name: 'OLDfu3A7' })).toBe('ignore');
  });
});

describe('normalizeUuid', () => {
  it.each([
    ['fe59', '0000FE59-0000-1000-8000-00805F9B34FB'],
    ['FE59', '0000FE59-0000-1000-8000-00805F9B34FB'],
    ['0000fe59', '0000FE59-0000-1000-8000-00805F9B34FB'],
    [IPS_LOWER, IPS_UPPER],
  ])('%s → %s', (a, b) => {
    expect(normalizeUuid(a)).toBe(b);
  });
});

describe('round 1: mergeAdvertisement (name is in the scan response, app_ble.c srdata)', () => {
  it('keeps the earlier non-empty name when a later packet has none, updates rssi', () => {
    const m = mergeAdvertisement({ name: 'OrangePro', serviceUUIDs: [IPS_UPPER], rssi: -80 }, { name: null, serviceUUIDs: null, rssi: -50 });
    expect(m.name).toBe('OrangePro');
    expect(m.rssi).toBe(-50);
    expect(classifyAdvertisement(m, ALT)).toBe('normal');
  });
  it('adds a name that only arrives in a later scan response', () => {
    const m = mergeAdvertisement({ name: null, serviceUUIDs: [IPS_LOWER], rssi: -70 }, { localName: 'My Link', serviceUUIDs: [] });
    expect(m.localName).toBe('My Link');
    expect(m.rssi).toBe(-70);
    expect(classifyAdvertisement(m, ALT)).toBe('normal');
  });
  it('unions service UUIDs from advertisement and scan response', () => {
    const m = mergeAdvertisement({ serviceUUIDs: ['fe59'] }, { serviceUUIDs: [IPS_LOWER] });
    expect([...(m.serviceUUIDs ?? [])].sort()).toEqual(['0000FE59-0000-1000-8000-00805F9B34FB', IPS_UPPER].sort());
  });
  it('first packet (no previous record)', () => {
    const m = mergeAdvertisement(undefined, { name: 'OrangeProDfu', rssi: -60 });
    expect(m.name).toBe('OrangeProDfu');
    expect(classifyAdvertisement(m, ALT)).toBe('recovery');
  });
});
