/// <reference types="jest" />
/// <reference types="node" />
/**
 * Expected codes come from the Nordic library sources (pinned versions):
 *  - iOS NordicDFU 4.17.0  Library/Classes/Implementation/DFUServiceDelegate.swift (enum DFUError)
 *  - Android dfu 2.12.1 / 2.11.0 (shipped; constants diffed identical) DfuBaseService.java (ERROR_*, ERROR_TYPE_*), error/SecureDfuError.java
 * Behaviour expectations come from ACCEPTANCE §2.1 / §2.2 / §2.3.
 */
import { classifyDfuError, shouldAutoRetry, abortMessage, DfuContext, DfuStateName } from '../dfuErrors';
import { setLocale } from '../i18n';

beforeEach(() => {
  setLocale('zh');
});

const ctx = (statesSeen: DfuStateName[], startedInRecovery = false): DfuContext => ({ statesSeen, startedInRecovery });
const PRE: DfuStateName[] = ['connecting', 'starting'];
const UPLOAD: DfuStateName[] = ['connecting', 'starting', 'enablingDfuMode', 'connecting', 'starting', 'uploading'];

// Android constants (DfuBaseService.java)
const A_TYPE_OTHER = 0;
const A_TYPE_COMM = 2;
const A_TYPE_REMOTE = 3;
const A_SECURE = 0x0200;
const A_SECURE_EXT = 0x0400;
const A_BUTTONLESS = 0x0800;
const A_DEVICE_DISCONNECTED = 0x1000;
const A_FILE_INVALID = 0x1003;
const A_BLUETOOTH_DISABLED = 0x100a;

describe('§2.3 bootloader rejection — clear Chinese reason, no auto retry', () => {
  it.each([
    ['ios', 26, undefined, '硬件'], // remoteExtendedErrorHwVersionFailure
    ['ios', 27, undefined, 'SoftDevice'], // remoteExtendedErrorSdVersionFailure
    ['ios', 32, undefined, '哈希'], // remoteExtendedErrorVerificationFailed = postvalidate fw hash (nrf_dfu_validation.c:999-1002)
    ['ios', 16, undefined, '签名'], // remoteSecureDFUSignatureMismatch
    ['ios', 28, undefined, '签名'], // remoteExtendedErrorSignatureMissing
    ['ios', 30, undefined, '哈希'], // remoteExtendedErrorHashFailed
    ['android', A_SECURE_EXT | 0x06, A_TYPE_REMOTE, '硬件'],
    ['android', A_SECURE_EXT | 0x07, A_TYPE_REMOTE, 'SoftDevice'],
    ['android', A_SECURE_EXT | 0x0c, A_TYPE_REMOTE, '哈希'], // EXT_ERROR_VERIFICATION_FAILED
    ['android', A_SECURE_EXT | 0x0a, A_TYPE_REMOTE, '哈希'],
  ] as const)('%s code %i → bootloader_rejected (%s)', (platform, code, errorType, word) => {
    const f = classifyDfuError({ platform, code, errorType }, ctx(UPLOAD));
    expect(f.kind).toBe('bootloader_rejected');
    expect(f.message).toContain(word);
    expect(f.message).toContain('120');
    expect(shouldAutoRetry(platform, f, 0)).toBe(false);
  });

  it.each([
    ['ios', 15],
    ['ios', 17],
    ['ios', 24],
    ['android', A_SECURE | 0x05],
    ['android', A_SECURE | 0x07],
  ] as const)('%s other remote secure error %i → bootloader_rejected', (platform, code) => {
    const f = classifyDfuError({ platform, code, errorType: platform === 'android' ? A_TYPE_REMOTE : undefined }, ctx(UPLOAD));
    expect(f.kind).toBe('bootloader_rejected');
  });
});

describe('§2.1 failure before entering bootloader — old FW intact, retry OK', () => {
  it.each([
    ['ios', 202, undefined], // deviceDisconnected
    ['ios', 201, undefined], // failedToConnect
    ['ios', 301, undefined], // serviceDiscoveryFailed
    ['android', A_DEVICE_DISCONNECTED, A_TYPE_OTHER],
    ['android', 133, A_TYPE_COMM],
  ] as const)('%s code %i before enablingDfuMode → before_bootloader', (platform, code, errorType) => {
    const f = classifyDfuError({ platform, code, errorType }, ctx(PRE));
    expect(f.kind).toBe('before_bootloader');
    expect(f.canRetry).toBe(true);
    expect(f.rescanRecovery).toBe(false);
    expect(f.message).toContain('旧固件');
    expect(shouldAutoRetry(platform, f, 0)).toBe(false);
  });

  it.each([
    ['ios', 97, undefined], // remoteButtonlessDFUNotBonded
    ['ios', 96, undefined], // remoteButtonlessDFUBusy
    ['ios', 92, undefined], // remoteButtonlessDFUOpCodeNotSupported
    ['android', A_BUTTONLESS | 0x02, A_TYPE_REMOTE],
    ['android', A_BUTTONLESS | 0x04, A_TYPE_REMOTE],
  ] as const)('%s buttonless remote error %i → before_bootloader even after enablingDfuMode', (platform, code, errorType) => {
    const f = classifyDfuError({ platform, code, errorType }, ctx(['connecting', 'starting', 'enablingDfuMode']));
    expect(f.kind).toBe('before_bootloader');
    expect(f.canRetry).toBe(true);
  });

  it('bluetooth turned off before the jump → before_bootloader with Bluetooth hint', () => {
    const f = classifyDfuError({ platform: 'android', code: A_BLUETOOTH_DISABLED, errorType: A_TYPE_OTHER }, ctx(PRE));
    expect(f.kind).toBe('before_bootloader');
    expect(f.message).toContain('蓝牙');
    const g = classifyDfuError({ platform: 'ios', code: 203 }, ctx(PRE));
    expect(g.kind).toBe('before_bootloader');
    expect(g.message).toContain('蓝牙');
  });
});

describe('§2.2 transfer interruption — device in 待恢复 state, rescan; 120 s auto-revert', () => {
  it.each([
    ['ios', 202, undefined],
    ['ios', 308, undefined], // bytesLost
    ['ios', 309, undefined], // crcError
    ['android', A_DEVICE_DISCONNECTED, A_TYPE_OTHER],
    ['android', 8, A_TYPE_COMM],
  ] as const)('%s code %i during upload → transfer_interrupted', (platform, code, errorType) => {
    const f = classifyDfuError({ platform, code, errorType }, ctx(UPLOAD));
    expect(f.kind).toBe('transfer_interrupted');
    expect(f.rescanRecovery).toBe(true);
    expect(f.canRetry).toBe(true);
    expect(f.message).toContain('待恢复');
    expect(f.message).toContain('120');
  });

  it('comm error after enablingDfuMode (jump probably happened) → transfer_interrupted', () => {
    const f = classifyDfuError({ platform: 'ios', code: 201 }, ctx(['connecting', 'starting', 'enablingDfuMode']));
    expect(f.kind).toBe('transfer_interrupted');
  });

  it('device was already in bootloader → any comm error is transfer_interrupted', () => {
    const f = classifyDfuError({ platform: 'ios', code: 202 }, ctx(['connecting'], true));
    expect(f.kind).toBe('transfer_interrupted');
  });

  it('bluetooth turned off mid-transfer → transfer_interrupted', () => {
    const f = classifyDfuError({ platform: 'ios', code: 203 }, ctx(UPLOAD));
    expect(f.kind).toBe('transfer_interrupted');
  });
});

describe('package / file errors', () => {
  it.each([
    ['ios', 102, undefined], // fileInvalid
    ['ios', 104, undefined], // initPacketRequired
    ['android', A_FILE_INVALID, A_TYPE_OTHER],
  ] as const)('%s %i → package_error, no retry', (platform, code, errorType) => {
    const f = classifyDfuError({ platform, code, errorType }, ctx([]));
    expect(f.kind).toBe('package_error');
    expect(f.canRetry).toBe(false);
  });
});

describe('auto-retry policy (§2.2: at most 3)', () => {
  it('iOS: app retries transfer interruptions up to 3 times', () => {
    expect(shouldAutoRetry('ios', { kind: 'transfer_interrupted' }, 0)).toBe(true);
    expect(shouldAutoRetry('ios', { kind: 'transfer_interrupted' }, 2)).toBe(true);
    expect(shouldAutoRetry('ios', { kind: 'transfer_interrupted' }, 3)).toBe(false);
  });
  it('Android: the Nordic service already retried 3 times (setNumberOfRetries(3)) → no app-level retry', () => {
    expect(shouldAutoRetry('android', { kind: 'transfer_interrupted' }, 0)).toBe(false);
  });
  it('never auto-retries rejection, package errors or pre-bootloader failures', () => {
    for (const p of ['ios', 'android'] as const) {
      expect(shouldAutoRetry(p, { kind: 'bootloader_rejected' }, 0)).toBe(false);
      expect(shouldAutoRetry(p, { kind: 'package_error' }, 0)).toBe(false);
      expect(shouldAutoRetry(p, { kind: 'before_bootloader' }, 0)).toBe(false);
    }
  });
});

describe('abort message', () => {
  it('abort before the jump → old firmware intact', () => {
    expect(abortMessage(ctx(PRE))).toContain('旧固件');
  });
  it('abort during upload → 待恢复 + 120 s', () => {
    const m = abortMessage(ctx(UPLOAD));
    expect(m).toContain('待恢复');
    expect(m).toContain('120');
  });
});

describe('all messages are Chinese', () => {
  it('sample', () => {
    const f = classifyDfuError({ platform: 'ios', code: 500 }, ctx(UPLOAD));
    expect(f.title + f.message).toMatch(/[\u4e00-\u9fa5]/);
  });
});

describe('round 1', () => {
  it('VERIFICATION_FAILED (ios 32 / android 0x040C) is a firmware hash failure, not a signature mismatch', () => {
    for (const e of [
      { platform: 'ios' as const, code: 32 },
      { platform: 'android' as const, code: A_SECURE_EXT | 0x0c, errorType: A_TYPE_REMOTE },
    ]) {
      const f = classifyDfuError(e, ctx(UPLOAD));
      expect(f.kind).toBe('bootloader_rejected');
      expect(f.message).toContain('哈希');
      expect(f.message).not.toContain('签名');
    }
  });
  it('INVALID_OBJECT (ios 15 / android 0x0205) mentions signature: nrf_dfu_validation_signature_check returns INVALID_OBJECT on a bad signature', () => {
    for (const e of [
      { platform: 'ios' as const, code: 15 },
      { platform: 'android' as const, code: A_SECURE | 0x05, errorType: A_TYPE_REMOTE },
    ]) {
      expect(classifyDfuError(e, ctx(UPLOAD)).message).toContain('签名');
    }
  });
  it.each([
    ['ios', 203, undefined],
    ['android', A_BLUETOOTH_DISABLED, A_TYPE_OTHER],
  ] as const)('%s Bluetooth turned off mid-transfer → recovery hint, ask to enable BT, NO auto retry', (platform, code, errorType) => {
    const f = classifyDfuError({ platform, code, errorType }, ctx(UPLOAD));
    expect(f.kind).toBe('transfer_interrupted');
    expect(f.cause).toBe('bluetooth_off');
    expect(f.message).toContain('打开蓝牙');
    expect(f.message).toContain('待恢复');
    expect(f.message).toContain('120');
    expect(shouldAutoRetry(platform, f, 0)).toBe(false);
  });
  it('ordinary mid-transfer disconnect on iOS still auto-retries', () => {
    const f = classifyDfuError({ platform: 'ios', code: 202 }, ctx(UPLOAD));
    expect(f.cause).toBeUndefined();
    expect(shouldAutoRetry('ios', f, 0)).toBe(true);
  });
});
