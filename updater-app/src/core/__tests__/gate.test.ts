/// <reference types="jest" />
/// <reference types="node" />
/** Expectations from ACCEPTANCE §1.2, §1.3, §1.5, §1.6 and the parent brief (recovery path). */
import { evaluateGate, GateInput, GateResult } from '../gate';
import { setLocale } from '../i18n';

beforeEach(() => {
  setLocale('zh');
});

const V = (major: number, minor: number) => ({ major, minor });
const ALL = { rileyLinkDisconnected: true, noActiveBolus: true, nearbyAndPhoneCharged: true };
const base = (over: Partial<GateInput> = {}): GateInput => ({
  mode: 'normal',
  device: { fw: V(3, 3), hw: V(1, 1), batteryPercent: 80 },
  pkg: { verified: true, version: V(3, 4), hw: V(1, 1) },
  checklist: ALL,
  reflashConfirmed: false,
  ...over,
});
const dev = (fw: [number, number], hw: [number, number], bat: number | null) => ({
  fw: V(...fw),
  hw: V(...hw),
  batteryPercent: bat,
});
const codes = (r: GateResult) => r.issues.map((i) => i.code).sort();
const sev = (r: GateResult, code: string) => r.issues.find((i) => i.code === code)?.severity;

describe('happy path', () => {
  it('HW 1.1, FW 3.3, battery 80, verified 3.4, checklist done → allow', () => {
    const r = evaluateGate(base());
    expect(r).toMatchObject({ decision: 'allow', canStart: true, needsReflashConfirm: false });
    expect(r.issues).toEqual([]);
  });
});

describe('§1.2 HW must be exactly 1.1', () => {
  it.each([
    [1, 0],
    [1, 2],
    [2, 6],
    [0, 0],
  ])('HW %i.%i → block', (a, b) => {
    const r = evaluateGate(base({ device: dev([3, 3], [a, b], 80) }));
    expect(r.decision).toBe('block');
    expect(r.canStart).toBe(false);
    expect(codes(r)).toContain('HW_UNSUPPORTED');
  });
});

describe('§1.5 battery thresholds', () => {
  it.each([0, 10, 19, 20])('%i%% → block', (b) => {
    const r = evaluateGate(base({ device: dev([3, 3], [1, 1], b) }));
    expect(r.canStart).toBe(false);
    expect(codes(r)).toEqual(['BATTERY_CRITICAL']);
  });
  it.each([21, 30, 40])('%i%% → warn but allowed', (b) => {
    const r = evaluateGate(base({ device: dev([3, 3], [1, 1], b) }));
    expect(r.decision).toBe('warn');
    expect(r.canStart).toBe(true);
    expect(codes(r)).toEqual(['BATTERY_LOW']);
    expect(sev(r, 'BATTERY_LOW')).toBe('warn');
  });
  it.each([41, 100])('%i%% → allow', (b) => {
    expect(evaluateGate(base({ device: dev([3, 3], [1, 1], b) })).decision).toBe('allow');
  });
  it('unreadable battery → block', () => {
    const r = evaluateGate(base({ device: dev([3, 3], [1, 1], null) }));
    expect(r.canStart).toBe(false);
    expect(codes(r)).toEqual(['BATTERY_UNKNOWN']);
  });
});

describe('§1.3 three-item checklist', () => {
  it.each(['rileyLinkDisconnected', 'noActiveBolus', 'nearbyAndPhoneCharged'] as const)(
    'unchecked %s → block',
    (k) => {
      const r = evaluateGate(base({ checklist: { ...ALL, [k]: false } }));
      expect(r.canStart).toBe(false);
      expect(codes(r)).toEqual(['CHECKLIST_INCOMPLETE']);
    },
  );
});

describe('§1.4 package must be verified', () => {
  it('unverified package → block', () => {
    const r = evaluateGate(base({ pkg: { verified: false, version: V(3, 4), hw: V(1, 1) } }));
    expect(r.canStart).toBe(false);
    expect(codes(r)).toEqual(['PACKAGE_NOT_VERIFIED']);
  });
  it('no package → block', () => {
    const r = evaluateGate(base({ pkg: null }));
    expect(r.canStart).toBe(false);
    expect(codes(r)).toEqual(['NO_PACKAGE']);
  });
});

describe('§1.6 version relations', () => {
  it('device already 3.5 + package 3.5 → needs second confirmation, says 已是最新', () => {
    const r = evaluateGate(base({ device: dev([3, 5], [1, 1], 80), pkg: { verified: true, version: V(3, 5), hw: V(1, 1) } }));
    expect(r.canStart).toBe(false);
    expect(r.needsReflashConfirm).toBe(true);
    expect(codes(r)).toEqual(['SAME_VERSION']);
    expect(r.issues[0].message).toContain('已是最新');
  });
  it('device 3.4 + package 3.5 → allow (customer upgrade path)', () => {
    const r = evaluateGate(base({ device: dev([3, 4], [1, 1], 80), pkg: { verified: true, version: V(3, 5), hw: V(1, 1) } }));
    expect(r).toMatchObject({ decision: 'allow', canStart: true, needsReflashConfirm: false });
    expect(r.issues).toEqual([]);
  });
  it('device 3.4 + package 3.4 → needs second confirmation, does NOT say 已是最新', () => {
    const r = evaluateGate(base({ device: dev([3, 4], [1, 1], 80) }));
    expect(r.canStart).toBe(false);
    expect(r.needsReflashConfirm).toBe(true);
    expect(codes(r)).toEqual(['SAME_VERSION']);
    expect(r.issues[0].message).not.toContain('已是最新');
  });
  it('same version after second confirmation → allowed with warning', () => {
    const r = evaluateGate(base({ device: dev([3, 5], [1, 1], 80), pkg: { verified: true, version: V(3, 5), hw: V(1, 1) }, reflashConfirmed: true }));
    expect(r.canStart).toBe(true);
    expect(r.decision).toBe('warn');
    expect(r.needsReflashConfirm).toBe(false);
    expect(codes(r)).toEqual(['SAME_VERSION']);
  });
  it('device 3.5 + package 3.4 → 降级 warning', () => {
    const r = evaluateGate(base({ device: dev([3, 5], [1, 1], 80), pkg: { verified: true, version: V(3, 4), hw: V(1, 1) } }));
    expect(r.canStart).toBe(true);
    expect(r.decision).toBe('warn');
    expect(codes(r)).toEqual(['DOWNGRADE']);
    expect(r.issues[0].message).toContain('降级');
  });
  it('device 3.4 + package 3.3 → 降级 warning', () => {
    const r = evaluateGate(base({ device: dev([3, 4], [1, 1], 80), pkg: { verified: true, version: V(3, 3), hw: V(1, 1) } }));
    expect(r.canStart).toBe(true);
    expect(r.decision).toBe('warn');
    expect(codes(r)).toEqual(['DOWNGRADE']);
    expect(r.issues[0].message).toContain('降级');
  });
  it('package hw (from file name) differs from device HW → block', () => {
    const r = evaluateGate(base({ pkg: { verified: true, version: V(1, 0), hw: V(2, 6) } }));
    expect(r.canStart).toBe(false);
    expect(codes(r)).toContain('PACKAGE_HW_MISMATCH');
  });
  it('unknown package version → allowed with warning', () => {
    const r = evaluateGate(base({ pkg: { verified: true, version: null, hw: null } }));
    expect(r.canStart).toBe(true);
    expect(r.decision).toBe('warn');
    expect(codes(r)).toEqual(['UNKNOWN_PACKAGE_VERSION']);
  });
});

describe('normal mode without device info', () => {
  it('→ block', () => {
    const r = evaluateGate(base({ device: null }));
    expect(r.canStart).toBe(false);
    expect(codes(r)).toEqual(['DEVICE_INFO_MISSING']);
  });
});

describe('recovery-mode device (bootloader)', () => {
  const rec = (over: Partial<GateInput> = {}) => base({ mode: 'recovery', device: null, ...over });
  it('skips version/battery but allows with verified package', () => {
    const r = evaluateGate(rec());
    expect(r.canStart).toBe(true);
    expect(r.decision).toBe('warn');
    expect(codes(r)).toEqual(['RECOVERY_MODE']);
  });
  it('still requires a verified package', () => {
    const r = evaluateGate(rec({ pkg: { verified: false, version: V(3, 4), hw: V(1, 1) } }));
    expect(r.canStart).toBe(false);
    expect(codes(r)).toContain('PACKAGE_NOT_VERIFIED');
  });
  it('still requires the checklist', () => {
    const r = evaluateGate(rec({ checklist: { ...ALL, noActiveBolus: false } }));
    expect(r.canStart).toBe(false);
    expect(codes(r)).toContain('CHECKLIST_INCOMPLETE');
  });
  it('package for another HW (file name hw 2.6) → block', () => {
    const r = evaluateGate(rec({ pkg: { verified: true, version: V(1, 0), hw: V(2, 6) } }));
    expect(r.canStart).toBe(false);
    expect(codes(r)).toContain('PACKAGE_HW_MISMATCH');
  });
});

describe('combined', () => {
  it('reports every blocking reason, all in Chinese', () => {
    const r = evaluateGate(base({ device: dev([3, 3], [1, 0], 15), checklist: { ...ALL, noActiveBolus: false } }));
    // device HW 1.0 vs package HW 1.1 is also a §1.6 "文件名中的 hw 与设备 HW 不一致" rejection
    // (see docs/evidence/test-corrections.md #1)
    expect(codes(r)).toEqual(['BATTERY_CRITICAL', 'CHECKLIST_INCOMPLETE', 'HW_UNSUPPORTED', 'PACKAGE_HW_MISMATCH']);
    for (const i of r.issues) expect(i.message).toMatch(/[\u4e00-\u9fa5]/);
  });
});
