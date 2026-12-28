/**
 * Runs one DFU session through the native orange-dfu module, including the app-level
 * retry policy (src/core/dfuErrors.ts shouldAutoRetry) for transfer interruptions.
 */
import { Platform } from 'react-native';
import OrangeDfu from '../../modules/orange-dfu';
import type { DfuProgressEvent } from '../../modules/orange-dfu';
import {
  abortMessage,
  classifyDfuError,
  DfuContext,
  DfuFailure,
  DfuStateName,
  MAX_APP_LEVEL_RETRIES,
  NativeDfuError,
  shouldAutoRetry,
} from '../core/dfuErrors';
import { ALT_DFU_NAME_PREFIX } from '../core/constants';
import { findDevice } from '../ble/bleClient';
import { recoveryRetryCriteria } from '../core/deviceMatch';

export interface DfuTarget {
  id: string;
  name: string;
  mode: 'normal' | 'recovery';
}

export type DfuRunResult =
  | { outcome: 'completed'; finalDeviceId: string }
  | { outcome: 'aborted'; message: string }
  | { outcome: 'failed'; failure: DfuFailure };

export interface DfuHandlers {
  onState: (s: DfuStateName) => void;
  onProgress: (p: DfuProgressEvent) => void;
  onRetry: (attempt: number, max: number) => void;
  onSearchingRecovery: () => void;
}

const PLATFORM: 'ios' | 'android' = Platform.OS === 'ios' ? 'ios' : 'android';

/** Short alternative bootloader name (≤ 18 bytes for iOS, ≤ 20 for the bootloader). */
function makeAltName(): string {
  const hex = Math.floor(Math.random() * 0x10000)
    .toString(16)
    .toUpperCase()
    .padStart(4, '0');
  return `${ALT_DFU_NAME_PREFIX}${hex}`;
}

type AttemptResult =
  | { type: 'completed' }
  | { type: 'aborted'; ctx: DfuContext }
  | { type: 'error'; err: NativeDfuError; ctx: DfuContext };

function attemptOnce(
  target: DfuTarget,
  fileUri: string,
  altName: string | undefined,
  startedInRecovery: boolean,
  handlers: DfuHandlers,
): Promise<AttemptResult> {
  return new Promise((resolve) => {
    const statesSeen: DfuStateName[] = [];
    const ctx = (): DfuContext => ({ startedInRecovery, statesSeen: [...statesSeen] });
    let settled = false;
    const settle = (r: AttemptResult) => {
      if (settled) return;
      settled = true;
      subs.forEach((s) => s.remove());
      resolve(r);
    };
    const subs = [
      OrangeDfu.addListener('onState', ({ state }) => {
        statesSeen.push(state);
        handlers.onState(state);
        if (state === 'completed') settle({ type: 'completed' });
        if (state === 'aborted') settle({ type: 'aborted', ctx: ctx() });
      }),
      OrangeDfu.addListener('onProgress', (p) => handlers.onProgress(p)),
      OrangeDfu.addListener('onError', (e) =>
        settle({
          type: 'error',
          err: { platform: e.platform, code: e.code, errorType: e.errorType, message: e.message },
          ctx: ctx(),
        }),
      ),
    ];
    OrangeDfu.startDfu({
      deviceId: target.id,
      fileUri,
      deviceName: target.name,
      alternativeAdvertisingName: altName,
      packetReceiptNotifications: 12,
      prepareDataObjectDelayMs: 300,
      numberOfRetries: 3,
    }).catch((e: unknown) => {
      // Could not even start (peripheral unknown, file unreadable...). Treat as a connection failure.
      settle({
        type: 'error',
        err:
          PLATFORM === 'ios'
            ? { platform: 'ios', code: 201, message: String((e as Error)?.message ?? e) }
            : { platform: 'android', code: 0, errorType: 2, message: String((e as Error)?.message ?? e) },
        ctx: ctx(),
      });
    });
  });
}

export class DfuRunner {
  private abortRequested = false;

  async abort(): Promise<void> {
    this.abortRequested = true;
    try {
      await OrangeDfu.abort();
    } catch {
      // not running
    }
  }

  /**
   * @param verifyFile re-verifies the exact file before every native start (P2-8); false → stop.
   */
  async run(
    target: DfuTarget,
    fileUri: string,
    handlers: DfuHandlers,
    verifyFile: () => Promise<boolean>,
  ): Promise<DfuRunResult> {
    const startedInRecovery0 = target.mode === 'recovery';
    // Alternative name only when we trigger the buttonless jump ourselves (normal-mode start on iOS).
    const altName = PLATFORM === 'ios' && !startedInRecovery0 ? makeAltName() : undefined;
    // How a retry may re-find THIS device in bootloader: exact alt name / exact id / MAC+1 — never "any device".
    const criteria = recoveryRetryCriteria({
      platform: PLATFORM,
      startedInRecovery: startedInRecovery0,
      targetId: target.id,
      altName,
    });
    let current = target;
    let startedInRecovery = startedInRecovery0;
    let retries = 0;
    for (;;) {
      if (!(await verifyFile())) {
        return {
          outcome: 'failed',
          failure: {
            kind: 'package_error',
            title: '升级包校验失败',
            message:
              '开始传输前重新校验升级包未通过（文件可能被修改或损坏），已停止。' +
              (retries > 0 || startedInRecovery0
                ? '设备可能处于“待恢复”状态，请重新选择升级包后从扫描页继续；约 120 秒无操作会自动回到旧固件。'
                : '设备未被改动。'),
            canRetry: false,
            rescanRecovery: retries > 0 || startedInRecovery0,
          },
        };
      }
      const r = await attemptOnce(current, fileUri, altName, startedInRecovery, handlers);
      if (r.type === 'completed') return { outcome: 'completed', finalDeviceId: current.id };
      if (r.type === 'aborted') return { outcome: 'aborted', message: abortMessage(r.ctx) };
      const failure = classifyDfuError(r.err, r.ctx);
      if (this.abortRequested) return { outcome: 'aborted', message: abortMessage(r.ctx) };
      if (!shouldAutoRetry(PLATFORM, failure, retries)) return { outcome: 'failed', failure };
      const manual: DfuRunResult = {
        outcome: 'failed',
        failure: {
          ...failure,
          message: `${failure.message}（未能自动找到这台设备的待恢复广播，请在扫描页的“待恢复”列表中手动选择继续。）`,
        },
      };
      if (!criteria) return manual;
      retries += 1;
      handlers.onRetry(retries, MAX_APP_LEVEL_RETRIES);
      handlers.onSearchingRecovery();
      const { best } = await findDevice({
        kind: 'recovery',
        criteria,
        timeoutMs: 20000,
        isCancelled: () => this.abortRequested,
      });
      if (this.abortRequested) return { outcome: 'aborted', message: abortMessage(r.ctx) };
      if (!best) return manual;
      current = { id: best.id, name: best.name, mode: 'recovery' };
      startedInRecovery = true;
    }
  }
}
