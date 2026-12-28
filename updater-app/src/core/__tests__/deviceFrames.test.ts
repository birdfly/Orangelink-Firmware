/// <reference types="jest" />
/// <reference types="node" />
/** Frame layouts from app_factory.c (stFctRespPkt_t, version_get) and app_config.c (cfg_send_status_pkt). */
import { parseDeviceFrame, VERSION_QUERY_WRITES, FACTORY_EXIT_WRITE } from '../deviceFrames';

const u8 = (a: number[]) => Uint8Array.from(a);

describe('version response [0xBB,0x09,0xAA,fwMaj,fwMin,hwMaj,hwMin]', () => {
  it('parses 3.4 / 1.1', () => {
    expect(parseDeviceFrame(u8([0xbb, 0x09, 0xaa, 3, 4, 1, 1]))).toEqual({
      kind: 'version',
      fw: { major: 3, minor: 4 },
      hw: { major: 1, minor: 1 },
    });
  });
  it('parses 3.2 / 2.6', () => {
    expect(parseDeviceFrame(u8([0xbb, 0x09, 0xaa, 3, 2, 2, 6]))).toEqual({
      kind: 'version',
      fw: { major: 3, minor: 2 },
      hw: { major: 2, minor: 6 },
    });
  });
  it('ignores error responses (errCode != 0xAA)', () => {
    expect(parseDeviceFrame(u8([0xbb, 0x09, 0xbb, 3, 4, 1, 1]))).toBeNull();
    expect(parseDeviceFrame(u8([0xbb, 0x09, 0xdd]))).toBeNull();
  });
  it('ignores other request types', () => {
    expect(parseDeviceFrame(u8([0xbb, 0x07, 0xaa, 80, 0, 0, 0]))).toBeNull();
  });
  it('ignores truncated / overlong frames', () => {
    expect(parseDeviceFrame(u8([0xbb, 0x09, 0xaa, 3, 4, 1]))).toBeNull();
    expect(parseDeviceFrame(u8([0xbb, 0x09, 0xaa, 3, 4, 1, 1, 0]))).toBeNull();
  });
});

describe('status push (26 B) [0xDD,0xFE,0xAA,fwMaj,fwMin,hwMaj,hwMin,vH,vL,level,16B motion]', () => {
  const status = (fw: [number, number], hw: [number, number], mv: number, level: number) =>
    u8([0xdd, 0xfe, 0xaa, fw[0], fw[1], hw[0], hw[1], mv >> 8, mv & 0xff, level, ...new Array(16).fill(0x5a)]);

  it('parses fw/hw/voltage/level', () => {
    const f = status([3, 4], [1, 1], 3000, 85);
    expect(f.length).toBe(26);
    expect(parseDeviceFrame(f)).toEqual({
      kind: 'status',
      fw: { major: 3, minor: 4 },
      hw: { major: 1, minor: 1 },
      batteryMillivolts: 3000,
      batteryLevel: 85,
    });
  });
  it('rejects wrong length', () => {
    expect(parseDeviceFrame(status([3, 4], [1, 1], 3000, 85).slice(0, 25))).toBeNull();
    expect(parseDeviceFrame(u8([...status([3, 4], [1, 1], 3000, 85), 0]))).toBeNull();
  });
  it('rejects wrong header', () => {
    const f = status([3, 4], [1, 1], 3000, 85);
    f[2] = 0xab;
    expect(parseDeviceFrame(f)).toBeNull();
    const g = status([3, 4], [1, 1], 3000, 85);
    g[1] = 0xfd;
    expect(parseDeviceFrame(g)).toBeNull();
  });
});

describe('misc', () => {
  it('empty / unrelated frames are ignored', () => {
    expect(parseDeviceFrame(u8([]))).toBeNull();
    expect(parseDeviceFrame(u8([0x01, 0x02, 0x03]))).toBeNull();
  });
  it('query sequence matches ACCEPTANCE (0xAA then [0xBB,0x09], exit 0xCC)', () => {
    expect(VERSION_QUERY_WRITES).toEqual([[0xaa], [0xbb, 0x09]]);
    expect(FACTORY_EXIT_WRITE).toEqual([0xcc]);
  });
});
