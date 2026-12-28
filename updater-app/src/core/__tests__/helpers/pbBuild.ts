/**
 * TEST-ONLY builders, written from nRF5 SDK dfu-cc.proto and mirroring
 * subg_to_ble/tools/make_dfu_zip.py build_init_command()/build_signed_packet().
 * Independent of src/core/dfuPackage.ts (no imports from it).
 */
import { zipSync, strToU8 } from 'fflate';
import { p256 } from '@noble/curves/nist.js';
import { sha256 } from '@noble/hashes/sha2.js';

export function varint(n: number): number[] {
  const out: number[] = [];
  let v = n;
  for (;;) {
    const b = v % 128;
    v = Math.floor(v / 128);
    if (v > 0) out.push(b | 0x80);
    else {
      out.push(b);
      return out;
    }
  }
}
export const fVarint = (field: number, val: number) => [...varint((field << 3) | 0), ...varint(val)];
export const fBytes = (field: number, data: ArrayLike<number>) => [
  ...varint((field << 3) | 2),
  ...varint(data.length),
  ...Array.from(data),
];

export interface InitSpec {
  fwVersion?: number | null;
  hwVersion?: number | null;
  /** packed encoding (default). */
  sdReq?: number[] | null;
  /** if set, emit each sd_req as an unpacked varint field instead. */
  sdReqUnpacked?: number[];
  type?: number | null;
  appSize?: number | null;
  hashType?: number;
  /** override the hash bytes stored in init (default sha256(bin) reversed = little-endian). */
  hashBytes?: Uint8Array;
  sdSize?: number;
  blSize?: number;
}

export function buildInit(bin: Uint8Array, spec: InitSpec = {}): Uint8Array {
  const s = {
    fwVersion: 0xff,
    hwVersion: 52,
    sdReq: [0xb8] as number[] | null,
    type: 0,
    appSize: bin.length,
    hashType: 3,
    ...spec,
  };
  const digestLe = spec.hashBytes ?? Uint8Array.from(sha256(bin)).reverse();
  const out: number[] = [];
  if (s.fwVersion != null) out.push(...fVarint(1, s.fwVersion));
  if (s.hwVersion != null) out.push(...fVarint(2, s.hwVersion));
  if (spec.sdReqUnpacked) for (const v of spec.sdReqUnpacked) out.push(...fVarint(3, v));
  else if (s.sdReq && s.sdReq.length) out.push(...fBytes(3, s.sdReq.flatMap((v) => varint(v))));
  if (s.type != null) out.push(...fVarint(4, s.type));
  out.push(...fVarint(5, spec.sdSize ?? 0), ...fVarint(6, spec.blSize ?? 0));
  if (s.appSize != null) out.push(...fVarint(7, s.appSize));
  out.push(...fBytes(8, [...fVarint(1, s.hashType), ...fBytes(2, digestLe)]));
  out.push(...fVarint(9, 0));
  out.push(...fBytes(10, [...fVarint(1, 1), ...fBytes(2, [])]));
  return Uint8Array.from(out);
}

/** Deterministic test-only key (NOT the xh5102 key). */
export const TEST_PRIV = Uint8Array.from(Array.from({ length: 32 }, (_, i) => (i * 7 + 13) & 0xff));

export function testPublicKeyHexLE(priv: Uint8Array = TEST_PRIV): string {
  const pub = p256.getPublicKey(priv, false); // 04 || X(BE) || Y(BE)
  const x = Array.from(pub.slice(1, 33)).reverse();
  const y = Array.from(pub.slice(33, 65)).reverse();
  return [...x, ...y].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export interface PacketSpec {
  opCode?: number | null;
  sigType?: number;
  unsigned?: boolean;
  /** sign this instead of the InitCommand bytes */
  signOver?: 'init' | 'command';
  priv?: Uint8Array;
  sigLength?: number;
  /** also emit an unsigned Packet.command (field 1) next to signed_command (field 2) */
  alsoUnsigned?: boolean;
}

export function buildDat(init: Uint8Array, spec: PacketSpec = {}): Uint8Array {
  const cmd: number[] = [];
  const op = spec.opCode === undefined ? 1 : spec.opCode;
  if (op !== null) cmd.push(...fVarint(1, op));
  cmd.push(...fBytes(2, init));
  if (spec.unsigned) return Uint8Array.from(fBytes(1, cmd));
  const msg = spec.signOver === 'command' ? Uint8Array.from(cmd) : init;
  const sig = p256.sign(sha256(msg), spec.priv ?? TEST_PRIV, { lowS: false });
  const r = Array.from(numTo32BE(sig.r)).reverse();
  const s = Array.from(numTo32BE(sig.s)).reverse();
  let sigLe = [...r, ...s];
  if (spec.sigLength !== undefined) sigLe = sigLe.slice(0, spec.sigLength);
  const signed = [...fBytes(1, cmd), ...fVarint(2, spec.sigType ?? 0), ...fBytes(3, sigLe)];
  const packet = [...(spec.alsoUnsigned ? fBytes(1, cmd) : []), ...fBytes(2, signed)];
  return Uint8Array.from(packet);
}

function numTo32BE(n: bigint): Uint8Array {
  const out = new Uint8Array(32);
  let v = n;
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

export interface ZipSpec {
  manifest?: unknown | string | null;
  files?: Record<string, Uint8Array>;
}

export function buildZip(bin: Uint8Array, dat: Uint8Array, spec: ZipSpec = {}): Uint8Array {
  const manifest =
    spec.manifest === undefined
      ? { manifest: { application: { bin_file: 'app.bin', dat_file: 'app.dat' } } }
      : spec.manifest;
  const files: Record<string, Uint8Array> = { 'app.bin': bin, 'app.dat': dat, ...(spec.files ?? {}) };
  if (manifest !== null) {
    files['manifest.json'] = strToU8(typeof manifest === 'string' ? manifest : JSON.stringify(manifest));
  }
  return zipSync(files);
}

/** A pseudo firmware image. */
export function fakeBin(len = 4096): Uint8Array {
  return Uint8Array.from(Array.from({ length: len }, (_, i) => (i * 31 + 7) & 0xff));
}

// ---- raw "stored" zip writer that allows duplicate entry names (fflate's zipSync cannot) ----
const CRC_TABLE = (() => {
  const t: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t.push(c >>> 0);
  }
  return t;
})();
function crc32(d: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < d.length; i++) c = CRC_TABLE[(c ^ d[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const u16 = (v: number) => [v & 0xff, (v >>> 8) & 0xff];
const u32 = (v: number) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];

export function buildRawZip(entries: [string, Uint8Array][]): Uint8Array {
  const local: number[] = [];
  const central: number[] = [];
  for (const [name, data] of entries) {
    const nameBytes = Array.from(strToU8(name));
    const crc = crc32(data);
    const offset = local.length;
    local.push(...u32(0x04034b50), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0x21));
    local.push(...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(nameBytes.length), ...u16(0));
    local.push(...nameBytes, ...Array.from(data));
    central.push(...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0x21));
    central.push(...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(nameBytes.length));
    central.push(...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset), ...nameBytes);
  }
  const eocd = [
    ...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(entries.length), ...u16(entries.length),
    ...u32(central.length), ...u32(local.length), ...u16(0),
  ];
  return Uint8Array.from([...local, ...central, ...eocd]);
}
