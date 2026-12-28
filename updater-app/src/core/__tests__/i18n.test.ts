/// <reference types="jest" />
/// <reference types="node" />
import { MESSAGES, getLocale, getMessages, resolveLocale, setLocale, subscribeLocale } from '../i18n';
import { formatVersion } from '../version';
import { verifyDfuPackage } from '../dfuPackage';
import { evaluateGate, getChecklistLabels } from '../gate';
import { abortMessage, classifyDfuError, DfuContext, resolveDfuFailure } from '../dfuErrors';
import { evaluatePostCheck } from '../postCheck';
import { planPostCheckTarget } from '../deviceMatch';

const CJK = /[\u4e00-\u9fa5]/;
const V = (major: number, minor: number) => ({ major, minor });
const ALL = { rileyLinkDisconnected: true, noActiveBolus: true, nearbyAndPhoneCharged: true };
const PRE: DfuContext = { startedInRecovery: false, statesSeen: ['connecting', 'starting'] };
const UPLOAD: DfuContext = { startedInRecovery: false, statesSeen: ['connecting', 'starting', 'enablingDfuMode', 'uploading'] };

afterEach(() => {
  setLocale('en');
});

describe('resolveLocale', () => {
  it.each([
    [['en-US'], 'en'],
    [['en_GB'], 'en'],
    [['zh-Hans-CN'], 'zh'],
    [['zh-CN'], 'zh'],
    [['zh-Hant-TW'], 'zh'],
    [['zh_SG'], 'zh'],
    [['ZH-hk'], 'zh'],
    [['en-US', 'zh-Hans-CN'], 'en'],
    [['zh-Hans-US', 'en-US'], 'zh'],
    [['ja-JP', 'zh-Hans'], 'zh'],
    [['de-DE', 'fr-FR'], 'en'],
    [[], 'en'],
    [['', '   '], 'en'],
    [null, 'en'],
    [undefined, 'en'],
  ] as const)('%p -> %s', (tags, expected) => {
    expect(resolveLocale(tags)).toBe(expected);
  });
});

describe('locale store & subscriptions', () => {
  it('notifies subscribers only when locale changes and stops after unsubscribe', () => {
    setLocale('en');
    const seen: string[] = [];
    const unsub = subscribeLocale((l) => seen.push(l));

    setLocale('en');
    expect(seen).toEqual([]);

    setLocale('zh');
    expect(getLocale()).toBe('zh');
    expect(seen).toEqual(['zh']);

    setLocale('zh');
    expect(seen).toEqual(['zh']);

    unsub();
    setLocale('en');
    expect(getLocale()).toBe('en');
    expect(seen).toEqual(['zh']);
  });
});

describe('dictionary parity & English CJK-leak guard', () => {
  function collectLeaves(obj: unknown, prefix = ''): Map<string, unknown> {
    const out = new Map<string, unknown>();
    if (obj === null || typeof obj !== 'object') {
      out.set(prefix, obj);
      return out;
    }
    if (Array.isArray(obj)) {
      obj.forEach((item, i) => {
        for (const [k, v] of collectLeaves(item, `${prefix}[${i}]`)) out.set(k, v);
      });
      return out;
    }
    for (const key of Object.keys(obj as Record<string, unknown>)) {
      const next = prefix ? `${prefix}.${key}` : key;
      for (const [k, v] of collectLeaves((obj as Record<string, unknown>)[key], next)) out.set(k, v);
    }
    return out;
  }

  it('en and zh have identical keys, non-empty strings, and en contains zero CJK characters', () => {
    const enLeaves = collectLeaves(MESSAGES.en);
    const zhLeaves = collectLeaves(MESSAGES.zh);
    expect([...enLeaves.keys()].sort()).toEqual([...zhLeaves.keys()].sort());

    for (const [key, enVal] of enLeaves) {
      const zhVal = zhLeaves.get(key);
      expect(typeof enVal).toBe(typeof zhVal);
      if (typeof enVal === 'string') {
        expect(enVal.trim().length).toBeGreaterThan(0);
        expect((zhVal as string).trim().length).toBeGreaterThan(0);
        expect({ key, hasCjk: CJK.test(enVal), value: enVal }).toEqual({ key, hasCjk: false, value: enVal });
      }
      if (typeof enVal === 'function') {
        const fnEn = enVal as (...args: unknown[]) => string;
        const fnZh = zhVal as (...args: unknown[]) => string;
        const sampleArgs = Array.from({ length: Math.max(fnEn.length, 1) }, (_, i) => (i === 0 ? 'X' : 120));
        const outEn = fnEn(...sampleArgs);
        const outZh = fnZh(...sampleArgs);
        expect(outEn.trim().length).toBeGreaterThan(0);
        expect(outZh.trim().length).toBeGreaterThan(0);
        expect({ key, hasCjk: CJK.test(outEn), value: outEn }).toEqual({ key, hasCjk: false, value: outEn });
      }
    }
  });
});

describe('dual-language core APIs (en + zh)', () => {
  it('formatVersion(null)', () => {
    expect(formatVersion(null, 'en')).toBe('Unknown');
    expect(formatVersion(null, 'zh')).toBe('未知');
  });

  it('verifyDfuPackage invalid zip', () => {
    const en = verifyDfuPackage(Uint8Array.from([1, 2, 3]), { locale: 'en' });
    const zh = verifyDfuPackage(Uint8Array.from([1, 2, 3]), { locale: 'zh' });
    expect(en.issues[0].message).not.toMatch(CJK);
    expect(zh.issues[0].message).toMatch(CJK);
  });

  it('evaluateGate & checklist labels switch cleanly', () => {
    const input = {
      mode: 'normal' as const,
      device: { fw: V(3, 5), hw: V(1, 0), batteryPercent: 15 },
      pkg: { verified: true, version: V(3, 5), hw: V(1, 1) },
      checklist: { ...ALL, noActiveBolus: false },
      reflashConfirmed: false,
    };
    const enGate = evaluateGate(input, 'en');
    const zhGate = evaluateGate(input, 'zh');
    expect(enGate.issues.map((i) => i.code)).toEqual(zhGate.issues.map((i) => i.code));
    for (const i of enGate.issues) expect(i.message).not.toMatch(CJK);
    for (const i of zhGate.issues) expect(i.message).toMatch(CJK);
    expect(getChecklistLabels('en').noActiveBolus).not.toMatch(CJK);
    expect(getChecklistLabels('zh').noActiveBolus).toMatch(CJK);
  });

  it('classifyDfuError & abortMessage in en and zh', () => {
    const samples = [
      { err: { platform: 'ios' as const, code: 26 }, ctx: UPLOAD },
      { err: { platform: 'ios' as const, code: 102 }, ctx: PRE },
      { err: { platform: 'ios' as const, code: 96 }, ctx: PRE },
      { err: { platform: 'ios' as const, code: 203 }, ctx: PRE },
      { err: { platform: 'ios' as const, code: 203 }, ctx: UPLOAD },
      { err: { platform: 'android' as const, code: 0x1000, errorType: 0 }, ctx: UPLOAD },
    ];
    for (const { err, ctx } of samples) {
      const en = classifyDfuError(err, ctx, 'en');
      const zh = classifyDfuError(err, ctx, 'zh');
      expect(en.kind).toBe(zh.kind);
      expect(en.title + en.message).not.toMatch(CJK);
      expect(zh.title + zh.message).toMatch(CJK);
    }
    expect(abortMessage(PRE, 'en')).not.toMatch(CJK);
    expect(abortMessage(UPLOAD, 'en')).not.toMatch(CJK);
    expect(abortMessage(UPLOAD, 'zh')).toMatch(CJK);
  });

  it('evaluatePostCheck covers all 5 statuses in en and zh', () => {
    const cases = [
      { pkgVersion: V(3, 5), readback: null, identity: 'exact' as const },
      { pkgVersion: V(3, 5), readback: { fw: V(3, 5), hw: V(1, 0) }, identity: 'exact' as const },
      { pkgVersion: V(3, 5), readback: { fw: V(3, 4), hw: V(1, 1) }, identity: 'exact' as const },
      { pkgVersion: V(3, 5), readback: { fw: V(3, 5), hw: V(1, 1) }, identity: 'unconfirmed' as const },
      { pkgVersion: null, readback: { fw: V(3, 5), hw: V(1, 1) }, identity: 'exact' as const },
      { pkgVersion: V(3, 5), readback: { fw: V(3, 5), hw: V(1, 1) }, identity: 'exact' as const },
    ];
    for (const c of cases) {
      const en = evaluatePostCheck(c, 'en');
      const zh = evaluatePostCheck(c, 'zh');
      expect(en.status).toBe(zh.status);
      expect(en.title + en.detail).not.toMatch(CJK);
      expect(zh.title + zh.detail).toMatch(CJK);
    }
  });

  it('planPostCheckTarget unverified reasons in en and zh', () => {
    const cases = [
      { platform: 'ios' as const, startedMode: 'normal' as const, targetId: 'A', found: [] },
      { platform: 'android' as const, startedMode: 'recovery' as const, targetId: 'bad-mac', found: [] },
      { platform: 'ios' as const, startedMode: 'recovery' as const, targetId: 'BOOT', found: [] },
      {
        platform: 'ios' as const,
        startedMode: 'recovery' as const,
        targetId: 'BOOT',
        found: [
          { id: '1', name: 'OrangePro', kind: 'normal' as const },
          { id: '2', name: 'OrangePro', kind: 'normal' as const },
        ],
      },
    ];
    for (const c of cases) {
      const en = planPostCheckTarget(c, 'en');
      const zh = planPostCheckTarget(c, 'zh');
      expect(en.action).toBe('unverified');
      expect(zh.action).toBe('unverified');
      if (en.action === 'unverified' && zh.action === 'unverified') {
        expect(en.reason).not.toMatch(CJK);
        expect(zh.reason).toMatch(CJK);
      }
    }
  });

  it('resolveDfuFailure re-localizes all failure source types cleanly', () => {
    const sources = [
      { type: 'native' as const, err: { platform: 'ios' as const, code: 202 }, ctx: UPLOAD, manualRecoveryHint: true },
      { type: 'native' as const, err: { platform: 'ios' as const, code: 26 }, ctx: UPLOAD },
      { type: 'revalidate_failed' as const, inRecovery: false },
      { type: 'revalidate_failed' as const, inRecovery: true },
      { type: 'unexpected' as const, rawMessage: 'boom' },
    ];
    for (const src of sources) {
      const en = resolveDfuFailure(src, 'en');
      const zh = resolveDfuFailure(src, 'zh');
      expect(en.kind).toBe(zh.kind);
      expect(en.title + en.message).not.toMatch(CJK);
      expect(zh.title + zh.message).toMatch(CJK);
    }
    expect(resolveDfuFailure(sources[0], 'en').message).toContain('Recovery Devices');
    expect(resolveDfuFailure(sources[0], 'zh').message).toContain('待恢复');
  });

  it('getMessages() defaults to current active locale', () => {
    setLocale('zh');
    expect(getMessages().common.appName).toContain('升级');
    setLocale('en');
    expect(getMessages().common.appName).toBe('OrangeLink Updater');
  });
});
