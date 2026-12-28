/**
 * NUS frames from the device — version response and 26-byte status push.
 *  - version (app_factory.c version_get): [0xBB hdr, 0x09 VERSION_GET, 0xAA success, fwMaj, fwMin, hwMaj, hwMin]
 *  - status  (app_config.c cfg_send_status_pkt, FW>=3.3): [0xDD,0xFE,0xAA, fwMaj, fwMin, hwMaj, hwMin,
 *             voltHi, voltLo, level, 16 B motion cfg] = 26 B
 * Any other frame is ignored (null).
 */
import { Version } from './version';

/** Write sequence for the version query (app_factory.c): enter factory mode, then VERSION_GET. */
export const VERSION_QUERY_WRITES: readonly number[][] = [[0xaa], [0xbb, 0x09]];
/** Leave factory mode. */
export const FACTORY_EXIT_WRITE: readonly number[] = [0xcc];

export type DeviceFrame =
  | { kind: 'version'; fw: Version; hw: Version }
  | { kind: 'status'; fw: Version; hw: Version; batteryMillivolts: number; batteryLevel: number };

const VERSION_FRAME_LEN = 7;
const STATUS_FRAME_LEN = 26;

export function parseDeviceFrame(bytes: Uint8Array): DeviceFrame | null {
  const b = bytes;
  if (b.length === VERSION_FRAME_LEN && b[0] === 0xbb && b[1] === 0x09 && b[2] === 0xaa) {
    return { kind: 'version', fw: { major: b[3], minor: b[4] }, hw: { major: b[5], minor: b[6] } };
  }
  if (b.length === STATUS_FRAME_LEN && b[0] === 0xdd && b[1] === 0xfe && b[2] === 0xaa) {
    return {
      kind: 'status',
      fw: { major: b[3], minor: b[4] },
      hw: { major: b[5], minor: b[6] },
      batteryMillivolts: (b[7] << 8) | b[8],
      batteryLevel: b[9],
    };
  }
  return null;
}
