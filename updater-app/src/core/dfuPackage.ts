/**
 * DFU package (.zip) verification — ACCEPTANCE §1.4 / §1.6. Pure TS (fflate + @noble), runs under Jest and Hermes.
 *
 * Init packet layout (nRF5 SDK dfu-cc.proto):
 *   Packet{2: SignedCommand{1: Command, 2: signature_type, 3: signature(64B r||s, each LE)}}
 *   Command{1: op_code (INIT=1), 2: InitCommand}
 *   InitCommand{1 fw_version, 2 hw_version, 3 sd_req (packed), 4 type (APPLICATION=0), 7 app_size,
 *               8 Hash{1 hash_type (SHA256=3), 2 hash (LE)}}
 *
 * Signed byte range (verified empirically against the vendor 3.2/3.3 and project 3.4 packages,
 * docs/evidence/signed-range-probe.txt): ECDSA-P256/SHA-256 over the serialized InitCommand bytes
 * (= Command field 2 payload), NOT over the outer Command. Matches the bootloader's
 * nrf_dfu_validation.c pb_decoding_callback, which captures the init field payload.
 */
import { unzipSync, strFromU8 } from 'fflate';
import { p256 } from '@noble/curves/nist.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { Version } from './version';
import { bytesToHex, equalBytes, hexToBytes, reversed } from './bytes';
import { BOOTLOADER_HW_VERSION, REQUIRED_SD_REQ, XH5102_PUBLIC_KEY_HEX } from './constants';

export type PackageIssueCode =
  | 'ZIP_INVALID'
  | 'ZIP_DUPLICATE_ENTRY'
  | 'INIT_AMBIGUOUS'
  | 'INIT_SIZE_FIELDS_INVALID'
  | 'MANIFEST_MISSING'
  | 'MANIFEST_INVALID'
  | 'NOT_APPLICATION_ONLY'
  | 'BIN_MISSING'
  | 'DAT_MISSING'
  | 'INIT_MALFORMED'
  | 'INIT_NOT_SIGNED'
  | 'SIGNATURE_TYPE_UNSUPPORTED'
  | 'OPCODE_NOT_INIT'
  | 'TYPE_NOT_APPLICATION'
  | 'HW_VERSION_MISMATCH'
  | 'SD_REQ_MISSING'
  | 'APP_SIZE_MISMATCH'
  | 'HASH_TYPE_UNSUPPORTED'
  | 'HASH_MISMATCH'
  | 'SIGNATURE_INVALID'
  | 'PACKAGE_SHA256_MISMATCH';

export interface PackageIssue {
  code: PackageIssueCode;
  /** Chinese, user-facing. */
  message: string;
}

export interface InitInfo {
  fwVersion?: number;
  hwVersion?: number;
  sdReq: number[];
  type?: number;
  appSize?: number;
  hashType?: number;
  /** Hash as stored in init (SHA-256 little-endian), hex. */
  hashHex?: string;
  isDebug?: boolean;
}

export interface PackageReport {
  ok: boolean;
  issues: PackageIssue[];
  /** SHA-256 of the whole zip, lowercase hex. */
  zipSha256: string;
  init?: InitInfo;
  binSize?: number;
  /** SHA-256 of app.bin (normal big-endian hex as printed by sha256sum). */
  binSha256?: string;
  signatureValid: boolean;
}

export interface VerifyOptions {
  /** 64-byte public key hex, x||y each little-endian (nrfutil pk[64] format). Default: xh5102. */
  publicKeyHex?: string;
  /** When set, the zip SHA-256 must equal this (bundled package pin). */
  expectedZipSha256?: string;
}

export interface FileNameVersion {
  sw: Version;
  hw: Version;
}

// dfu-cc.proto enum values
const OPCODE_INIT = 1;
const FWTYPE_APPLICATION = 0;
const HASH_SHA256 = 3;
const SIG_ECDSA_P256_SHA256 = 0;

/** nRF52810 flash is 192 KB; anything far bigger is not a valid image (also guards zip bombs). */
const MAX_ENTRY_SIZE = 1024 * 1024;

const MESSAGES: Record<PackageIssueCode, string> = {
  ZIP_INVALID: '文件不是有效的 zip 升级包',
  ZIP_DUPLICATE_ENTRY: 'zip 中有重名文件（可能被篡改），拒绝使用',
  INIT_AMBIGUOUS: 'init 包同时包含未签名和已签名的命令，拒绝使用',
  INIT_SIZE_FIELDS_INVALID: 'init 包声明了 SoftDevice/Bootloader 大小，但本工具只允许应用固件',
  MANIFEST_MISSING: '升级包缺少 manifest.json',
  MANIFEST_INVALID: 'manifest.json 格式错误',
  NOT_APPLICATION_ONLY: '升级包必须只包含应用固件（application），不能包含 SoftDevice 或 Bootloader',
  BIN_MISSING: '升级包缺少固件文件（.bin）',
  DAT_MISSING: '升级包缺少 init 包（.dat）',
  INIT_MALFORMED: 'init 包格式错误，无法解析',
  INIT_NOT_SIGNED: 'init 包没有签名',
  SIGNATURE_TYPE_UNSUPPORTED: '签名类型不是 ECDSA-P256-SHA256',
  OPCODE_NOT_INIT: 'init 包的命令类型不是 INIT',
  TYPE_NOT_APPLICATION: 'init 包的固件类型不是 APPLICATION',
  HW_VERSION_MISMATCH: `init 包的 hw_version 不是 ${BOOTLOADER_HW_VERSION}，与设备 bootloader 不匹配`,
  SD_REQ_MISSING: `init 包的 sd_req 不含 0x${REQUIRED_SD_REQ.toString(16).toUpperCase()}，与设备 SoftDevice 不匹配`,
  APP_SIZE_MISMATCH: 'init 包记录的固件大小与 .bin 文件长度不一致',
  HASH_TYPE_UNSUPPORTED: 'init 包的哈希类型不是 SHA-256',
  HASH_MISMATCH: '固件文件的 SHA-256 与 init 包记录的不一致（文件可能被篡改或损坏）',
  SIGNATURE_INVALID: '签名校验失败：该升级包不是用 OrangeLink 官方密钥签名的',
  PACKAGE_SHA256_MISMATCH: '内置升级包的 SHA-256 与预期不一致（文件可能损坏）',
};

// ---------------------------------------------------------------- minimal protobuf reader

interface PbField {
  num: number;
  wire: number;
  int?: number;
  bytes?: Uint8Array;
}

class PbError extends Error {}

function readVarint(buf: Uint8Array, pos: number): [number, number] {
  let val = 0;
  let mul = 1;
  for (let i = 0; i < 10; i++) {
    if (pos >= buf.length) throw new PbError('truncated varint');
    const b = buf[pos++];
    val += (b & 0x7f) * mul;
    if (!(b & 0x80)) {
      if (!Number.isSafeInteger(val)) throw new PbError('varint too large');
      return [val, pos];
    }
    mul *= 128;
  }
  throw new PbError('varint too long');
}

function parsePb(buf: Uint8Array): PbField[] {
  const out: PbField[] = [];
  let pos = 0;
  while (pos < buf.length) {
    let tag: number;
    [tag, pos] = readVarint(buf, pos);
    const num = Math.floor(tag / 8);
    const wire = tag & 7;
    if (num === 0) throw new PbError('field 0');
    if (wire === 0) {
      let v: number;
      [v, pos] = readVarint(buf, pos);
      out.push({ num, wire, int: v });
    } else if (wire === 2) {
      let len: number;
      [len, pos] = readVarint(buf, pos);
      if (pos + len > buf.length) throw new PbError('truncated bytes');
      out.push({ num, wire, bytes: buf.subarray(pos, pos + len) });
      pos += len;
    } else if (wire === 1 || wire === 5) {
      const n = wire === 1 ? 8 : 4;
      if (pos + n > buf.length) throw new PbError('truncated fixed');
      out.push({ num, wire, bytes: buf.subarray(pos, pos + n) });
      pos += n;
    } else {
      throw new PbError(`unsupported wire type ${wire}`);
    }
  }
  return out;
}

/** Singular field: undefined if absent, throws on duplicates or wrong wire type. */
function single(fields: PbField[], num: number, wire: 0 | 2): PbField | undefined {
  const hits = fields.filter((f) => f.num === num);
  if (hits.length === 0) return undefined;
  if (hits.length > 1) throw new PbError(`duplicate field ${num}`);
  if (hits[0].wire !== wire) throw new PbError(`field ${num} wrong wire type`);
  return hits[0];
}
const singleInt = (f: PbField[], n: number) => single(f, n, 0)?.int;
const singleBytes = (f: PbField[], n: number) => single(f, n, 2)?.bytes;

function repeatedUint(fields: PbField[], num: number): number[] {
  const out: number[] = [];
  for (const f of fields) {
    if (f.num !== num) continue;
    if (f.wire === 0) out.push(f.int!);
    else if (f.wire === 2) {
      let pos = 0;
      const b = f.bytes!;
      while (pos < b.length) {
        let v: number;
        [v, pos] = readVarint(b, pos);
        out.push(v);
      }
    } else throw new PbError(`field ${num} wrong wire type`);
  }
  return out;
}

// ---------------------------------------------------------------- public API

export function sha256Hex(data: Uint8Array): string {
  return bytesToHex(sha256(data));
}

export function parseFileNameVersion(fileName: string): FileNameVersion | null {
  const m = /sw(\d+)\.(\d+)_hw(\d+)\.(\d+)/i.exec(fileName ?? '');
  if (!m) return null;
  return {
    sw: { major: Number(m[1]), minor: Number(m[2]) },
    hw: { major: Number(m[3]), minor: Number(m[4]) },
  };
}

function verifySignature(initBytes: Uint8Array, sigLe: Uint8Array, publicKeyHex: string): boolean {
  try {
    const pk = hexToBytes(publicKeyHex);
    if (pk.length !== 64 || sigLe.length !== 64) return false;
    const pub = new Uint8Array(65);
    pub[0] = 0x04;
    pub.set(reversed(pk.subarray(0, 32)), 1);
    pub.set(reversed(pk.subarray(32, 64)), 33);
    const sigBe = new Uint8Array(64);
    sigBe.set(reversed(sigLe.subarray(0, 32)), 0);
    sigBe.set(reversed(sigLe.subarray(32, 64)), 32);
    return p256.verify(sigBe, sha256(initBytes), pub, { prehash: false, lowS: false, format: 'compact' });
  } catch {
    return false;
  }
}

export function verifyDfuPackage(zip: Uint8Array, opts: VerifyOptions = {}): PackageReport {
  const issues: PackageIssue[] = [];
  const add = (code: PackageIssueCode) => {
    if (!issues.some((i) => i.code === code)) issues.push({ code, message: MESSAGES[code] });
  };
  const report: PackageReport = { ok: false, issues, zipSha256: sha256Hex(zip), signatureValid: false };
  const finish = () => {
    report.ok = issues.length === 0;
    return report;
  };

  if (opts.expectedZipSha256 && report.zipSha256 !== opts.expectedZipSha256.toLowerCase()) {
    add('PACKAGE_SHA256_MISMATCH');
  }

  let files: Record<string, Uint8Array>;
  const names = new Set<string>();
  let duplicate = false;
  try {
    files = unzipSync(zip, {
      filter: (f) => {
        if (names.has(f.name)) duplicate = true;
        names.add(f.name);
        return f.originalSize <= MAX_ENTRY_SIZE;
      },
    });
  } catch {
    add('ZIP_INVALID');
    return finish();
  }
  if (duplicate) {
    // Two entries with the same name: which one a consumer (e.g. the native DFU library) picks is undefined.
    add('ZIP_DUPLICATE_ENTRY');
    return finish();
  }

  const manifestRaw = files['manifest.json'];
  if (!manifestRaw) {
    add('MANIFEST_MISSING');
    return finish();
  }
  let manifest: Record<string, unknown>;
  try {
    const parsed = JSON.parse(strFromU8(manifestRaw));
    if (!parsed || typeof parsed.manifest !== 'object' || parsed.manifest === null || Array.isArray(parsed.manifest)) {
      throw new Error('no manifest object');
    }
    manifest = parsed.manifest;
  } catch {
    add('MANIFEST_INVALID');
    return finish();
  }

  const keys = Object.keys(manifest);
  if (keys.length !== 1 || keys[0] !== 'application') add('NOT_APPLICATION_ONLY');
  const app = manifest.application as { bin_file?: unknown; dat_file?: unknown } | undefined;
  if (!app) return finish();
  if (typeof app !== 'object' || typeof app.bin_file !== 'string' || typeof app.dat_file !== 'string') {
    add('MANIFEST_INVALID');
    return finish();
  }
  const bin = files[app.bin_file];
  const dat = files[app.dat_file];
  if (!bin) add('BIN_MISSING');
  if (!dat) add('DAT_MISSING');
  if (!bin || !dat) return finish();

  report.binSize = bin.length;
  const binDigest = sha256(bin);
  report.binSha256 = bytesToHex(binDigest);

  let signed = false;
  let sigType: number | undefined;
  let sig: Uint8Array | undefined;
  let opCode: number | undefined;
  let initBytes: Uint8Array | undefined;
  let init: InitInfo;
  let hashBytes: Uint8Array | undefined;
  let ambiguous = false;
  let sdSize: number | undefined;
  let blSize: number | undefined;
  try {
    const pkt = parsePb(dat);
    const signedCmd = singleBytes(pkt, 2);
    const unsignedCmd = singleBytes(pkt, 1);
    if (signedCmd && unsignedCmd) ambiguous = true;
    let cmdBytes: Uint8Array | undefined;
    if (signedCmd) {
      signed = true;
      const sc = parsePb(signedCmd);
      cmdBytes = singleBytes(sc, 1);
      sigType = singleInt(sc, 2);
      sig = singleBytes(sc, 3);
      if (!cmdBytes || sigType === undefined || !sig) throw new PbError('incomplete SignedCommand');
    } else {
      cmdBytes = unsignedCmd;
      if (!cmdBytes) throw new PbError('no command');
    }
    const cmd = parsePb(cmdBytes);
    opCode = singleInt(cmd, 1);
    initBytes = singleBytes(cmd, 2);
    if (!initBytes) throw new PbError('no InitCommand');
    const f = parsePb(initBytes);
    const hashMsg = singleBytes(f, 8);
    let hashType: number | undefined;
    if (hashMsg) {
      const h = parsePb(hashMsg);
      hashType = singleInt(h, 1);
      hashBytes = singleBytes(h, 2);
    }
    const isDebug = singleInt(f, 9);
    sdSize = singleInt(f, 5);
    blSize = singleInt(f, 6);
    init = {
      fwVersion: singleInt(f, 1),
      hwVersion: singleInt(f, 2),
      sdReq: repeatedUint(f, 3),
      type: singleInt(f, 4),
      appSize: singleInt(f, 7),
      hashType,
      hashHex: hashBytes ? bytesToHex(hashBytes) : undefined,
      isDebug: isDebug === undefined ? undefined : isDebug !== 0,
    };
  } catch {
    add('INIT_MALFORMED');
    return finish();
  }
  report.init = init;
  if (ambiguous) {
    add('INIT_AMBIGUOUS');
    return finish();
  }

  if (!signed) add('INIT_NOT_SIGNED');
  if (opCode !== OPCODE_INIT) add('OPCODE_NOT_INIT');
  if (init.type !== FWTYPE_APPLICATION) add('TYPE_NOT_APPLICATION');
  if (init.hwVersion !== BOOTLOADER_HW_VERSION) add('HW_VERSION_MISMATCH');
  if (!init.sdReq.includes(REQUIRED_SD_REQ)) add('SD_REQ_MISSING');
  if (init.appSize !== bin.length) add('APP_SIZE_MISMATCH');
  if ((sdSize ?? 0) !== 0 || (blSize ?? 0) !== 0) add('INIT_SIZE_FIELDS_INVALID');
  if (init.hashType !== HASH_SHA256) add('HASH_TYPE_UNSUPPORTED');
  else if (!hashBytes || !equalBytes(hashBytes, reversed(binDigest))) add('HASH_MISMATCH');

  if (signed) {
    if (sigType !== SIG_ECDSA_P256_SHA256) add('SIGNATURE_TYPE_UNSUPPORTED');
    else {
      report.signatureValid = verifySignature(initBytes, sig!, opts.publicKeyHex ?? XH5102_PUBLIC_KEY_HEX);
      if (!report.signatureValid) add('SIGNATURE_INVALID');
    }
  }
  return finish();
}
