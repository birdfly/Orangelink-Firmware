import type { DfuStateName } from '../../../src/core/dfuErrors';

export type DfuProgressEvent = {
  percent: number;
  partsTotal: number;
  currentPart: number;
  /** bytes per second */
  avgSpeed: number;
};

export type DfuStateEvent = { state: DfuStateName };

export type DfuErrorEvent = {
  platform: 'ios' | 'android';
  /** iOS: DFUError raw value; Android: DfuProgressListener.onError `error` */
  code: number;
  /** Android only: DfuBaseService.ERROR_TYPE_* */
  errorType?: number;
  message: string;
};

export type DfuLogEvent = { level: number; message: string };

export type OrangeDfuModuleEvents = {
  onProgress: (e: DfuProgressEvent) => void;
  onState: (e: DfuStateEvent) => void;
  onError: (e: DfuErrorEvent) => void;
  onLog: (e: DfuLogEvent) => void;
};

export type StartDfuOptions = {
  /** iOS: CBPeripheral UUID; Android: MAC address (as reported by react-native-ble-plx). */
  deviceId: string;
  /** Local file URI of the DFU zip (file:// ; Android also content://). */
  fileUri: string;
  deviceName?: string;
  /** iOS only: name the bootloader advertises after the jump (<= 18 bytes). */
  alternativeAdvertisingName?: string;
  packetReceiptNotifications?: number;
  prepareDataObjectDelayMs?: number;
  /** Android only: DfuServiceInitiator.setNumberOfRetries */
  numberOfRetries?: number;
};
