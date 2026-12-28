/// <reference types="jest" />
/// <reference types="node" />
/** Expectations from ACCEPTANCE §1.7, §2.6 and §1.6 (unknown-version packages). */
import { evaluatePostCheck } from '../postCheck';
import { setLocale } from '../i18n';

beforeEach(() => {
  setLocale('zh');
});

const V = (major: number, minor: number) => ({ major, minor });

describe('§1.7 success only when read-back FW equals package version', () => {
  it('pkg 3.4, read 3.4 / HW 1.1 → 升级成功', () => {
    const r = evaluatePostCheck({ pkgVersion: V(3, 4), readback: { fw: V(3, 4), hw: V(1, 1) }, identity: 'exact' });
    expect(r.status).toBe('success');
    expect(r.passed).toBe(true);
    expect(r.title).toBe('升级成功');
  });
  it('pkg 3.4, read 3.3 → not success', () => {
    const r = evaluatePostCheck({ pkgVersion: V(3, 4), readback: { fw: V(3, 3), hw: V(1, 1) }, identity: 'exact' });
    expect(r.status).toBe('mismatch');
    expect(r.passed).toBe(false);
    expect(r.title).not.toContain('成功');
    expect(r.detail).toContain('3.3');
    expect(r.detail).toContain('3.4');
    expect(r.canRecheck).toBe(true);
  });
  it('pkg 3.4, read 3.4 but HW 1.0 → not success', () => {
    const r = evaluatePostCheck({ pkgVersion: V(3, 4), readback: { fw: V(3, 4), hw: V(1, 0) }, identity: 'exact' });
    expect(r.status).toBe('mismatch');
    expect(r.passed).toBe(false);
  });
});

describe('§2.6 read-back failed', () => {
  it.each([V(3, 4), null])('pkg %p, no read-back → 传输已完成，未能复核 + 重新复核', (pkgVersion) => {
    const r = evaluatePostCheck({ pkgVersion, readback: null, identity: 'exact' });
    expect(r.status).toBe('unverified');
    expect(r.passed).toBe(false);
    expect(r.title).toBe('传输已完成，未能复核');
    expect(r.title).not.toContain('成功');
    expect(r.canRecheck).toBe(true);
  });
});

describe('§1.6 unknown package version', () => {
  it('device online with HW 1.1 → passes, shows FW read truthfully, does not claim version match', () => {
    const r = evaluatePostCheck({ pkgVersion: null, readback: { fw: V(3, 4), hw: V(1, 1) }, identity: 'exact' });
    expect(r.status).toBe('online_unknown_version');
    expect(r.passed).toBe(true);
    expect(r.detail).toContain('3.4');
    expect(r.title).not.toBe('升级成功');
  });
  it('device online but HW not 1.1 → not passed', () => {
    const r = evaluatePostCheck({ pkgVersion: null, readback: { fw: V(3, 4), hw: V(2, 6) }, identity: 'exact' });
    expect(r.status).toBe('mismatch');
    expect(r.passed).toBe(false);
  });
});

describe('round 1: identity of the read-back device (iOS recovery path)', () => {
  it('unconfirmed single nearby device already on 3.4 → NOT success, asks for confirmation', () => {
    const r = evaluatePostCheck({ pkgVersion: V(3, 4), readback: { fw: V(3, 4), hw: V(1, 1) }, identity: 'unconfirmed' });
    expect(r.status).toBe('needs_confirmation');
    expect(r.passed).toBe(false);
    expect(r.title).not.toContain('成功');
    expect(r.detail).toContain('3.4');
  });
  it('unconfirmed + unknown package version → NOT passed either', () => {
    const r = evaluatePostCheck({ pkgVersion: null, readback: { fw: V(3, 4), hw: V(1, 1) }, identity: 'unconfirmed' });
    expect(r.status).toBe('needs_confirmation');
    expect(r.passed).toBe(false);
  });
  it('user confirmed → success', () => {
    const r = evaluatePostCheck({ pkgVersion: V(3, 4), readback: { fw: V(3, 4), hw: V(1, 1) }, identity: 'user_confirmed' });
    expect(r.status).toBe('success');
    expect(r.passed).toBe(true);
  });
  it('unconfirmed but version mismatch → mismatch (never success)', () => {
    const r = evaluatePostCheck({ pkgVersion: V(3, 4), readback: { fw: V(3, 3), hw: V(1, 1) }, identity: 'unconfirmed' });
    expect(r.status).toBe('mismatch');
    expect(r.passed).toBe(false);
  });
});
