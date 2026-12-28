/// <reference types="jest" />
/// <reference types="node" />
/**
 * Expected values come from: ACCEPTANCE.md, subg_to_ble/tools/make_dfu_zip.py --verify output
 * (docs/evidence/reference-verifier.txt), dfu-cc.proto, and the real files — never from the implementation.
 */
import * as fs from 'fs';
import * as path from 'path';
import { verifyDfuPackage, parseFileNameVersion, PackageReport } from '../dfuPackage';
import { buildInit, buildDat, buildRawZip, buildZip, fakeBin, testPublicKeyHexLE } from './helpers/pbBuild';
import { strToU8 } from 'fflate';
import { setLocale } from '../i18n';

beforeEach(() => {
  setLocale('zh');
});

const VEC = path.join(__dirname, '../../../test-vectors');
const load = (n: string) => new Uint8Array(fs.readFileSync(path.join(VEC, n)));
const codes = (r: PackageReport) => r.issues.map((i) => i.code).sort();
const TEST_KEY = testPublicKeyHexLE();
/** ACCEPTANCE.md §范围: bundled package SHA-256 */
const PIN_34 = '25f2449d03c4991e0bc9eabaae18dbdaf6f1b55ee73a0b2a6307cb6488f3239f';
const PIN_35 = 'bef633d865d80d220ea9770c56e454aa531cc91c2db5b792c93987fadff5da55';

describe('real vectors (expectations from make_dfu_zip.py --verify)', () => {
  it.each([
    ['orangePro_dfu_sw3.5_hw1.1.zip', 39904],
    ['orangePro_dfu_sw3.4_hw1.1.zip', 39696],
    ['orangePro_dfu_sw3.3_hw1.1_20211126_2.zip', 32532],
    ['orangePro_dfu_sw3.2_hw1.1_20210930.zip', 32388],
  ])('%s passes every check', (name, appSize) => {
    const r = verifyDfuPackage(load(name));
    expect(r.issues).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.signatureValid).toBe(true);
    expect(r.init?.fwVersion).toBe(0xff);
    expect(r.init?.hwVersion).toBe(52);
    expect(r.init?.sdReq).toEqual([0xb8]);
    expect(r.init?.type).toBe(0); // dfu-cc.proto FwType.APPLICATION = 0
    expect(r.init?.appSize).toBe(appSize);
    expect(r.binSize).toBe(appSize);
  });

  it('3.5 bin sha256 matches hashlib (make_dfu_zip.py --verify)', () => {
    const r = verifyDfuPackage(load('orangePro_dfu_sw3.5_hw1.1.zip'));
    expect(r.binSha256).toBe('443828873a39992b5249573fe434199bfa0e86ccb175c35f81339890daf18066');
    // init stores it little-endian (reversed)
    expect(r.init?.hashHex).toBe('6680f1da909833815fc375b1cc860efa9b1934e43f5749522b99393a87283844');
  });

  it('3.4 bin sha256 matches hashlib (signed-range-probe.txt)', () => {
    const r = verifyDfuPackage(load('orangePro_dfu_sw3.4_hw1.1.zip'));
    expect(r.binSha256).toBe('33c0b86cb956d3cdbba528806ac935856e16bdbfb8a073324422f76fda305c45');
    // init stores it little-endian (reversed)
    expect(r.init?.hashHex).toBe('455c30da6ff722443273a0b8bfbd166e8535c96a8028a5bbcdd356b96cb8c033');
  });

  it('vendor sw1.0_hw2.6 (other key) is rejected — only the signature fails', () => {
    const r = verifyDfuPackage(load('orangePro_dfu_sw1.0_hw2.6_20210622_test2.zip'));
    expect(r.ok).toBe(false);
    expect(r.signatureValid).toBe(false);
    expect(codes(r)).toEqual(['SIGNATURE_INVALID']);
  });

  it('tampered bin byte is rejected (HASH_MISMATCH only)', () => {
    const r = verifyDfuPackage(load('tampered_bin_sw3.4_hw1.1.zip'));
    expect(r.ok).toBe(false);
    expect(codes(r)).toEqual(['HASH_MISMATCH']);
  });

  it('tampered signature byte is rejected (SIGNATURE_INVALID only)', () => {
    const r = verifyDfuPackage(load('tampered_sig_sw3.4_hw1.1.zip'));
    expect(r.ok).toBe(false);
    expect(codes(r)).toEqual(['SIGNATURE_INVALID']);
  });

  it('bundled pin: 3.5 zip sha256 equals ACCEPTANCE pin', () => {
    const r = verifyDfuPackage(load('orangePro_dfu_sw3.5_hw1.1.zip'), { expectedZipSha256: PIN_35 });
    expect(r.zipSha256).toBe(PIN_35);
    expect(r.ok).toBe(true);
  });

  it('bundled pin: 3.4 zip sha256 equals historical pin', () => {
    const r = verifyDfuPackage(load('orangePro_dfu_sw3.4_hw1.1.zip'), { expectedZipSha256: PIN_34 });
    expect(r.zipSha256).toBe(PIN_34);
    expect(r.ok).toBe(true);
  });

  it('pin mismatch is rejected even though the package itself is valid', () => {
    const r = verifyDfuPackage(load('orangePro_dfu_sw3.3_hw1.1_20211126_2.zip'), { expectedZipSha256: PIN_34 });
    expect(r.zipSha256).toBe('9ed15f2bbfb8b6ce123327248ac25340ce0183100a0e83c050d07b88303f3a94');
    expect(r.ok).toBe(false);
    expect(codes(r)).toEqual(['PACKAGE_SHA256_MISMATCH']);
  });

  it('every issue carries a Chinese message', () => {
    const r = verifyDfuPackage(load('orangePro_dfu_sw1.0_hw2.6_20210622_test2.zip'));
    for (const i of r.issues) expect(i.message).toMatch(/[\u4e00-\u9fa5]/);
  });
});

describe('hand-built packages per dfu-cc.proto, signed with a test key', () => {
  const bin = fakeBin();
  const make = (initSpec = {}, datSpec = {}, zipSpec = {}) =>
    buildZip(bin, buildDat(buildInit(bin, initSpec), datSpec), zipSpec);
  const check = (zip: Uint8Array) => verifyDfuPackage(zip, { publicKeyHex: TEST_KEY });

  it('positive control: well-formed package passes with the test key', () => {
    const r = check(make());
    expect(r.issues).toEqual([]);
    expect(r.ok).toBe(true);
  });

  it('positive control: same package fails under the default xh5102 key', () => {
    expect(codes(verifyDfuPackage(make()))).toEqual(['SIGNATURE_INVALID']);
  });

  it('signature computed over the outer Command (not InitCommand) is rejected', () => {
    expect(codes(check(make({}, { signOver: 'command' })))).toEqual(['SIGNATURE_INVALID']);
  });

  it('wrong hw_version (53) is rejected', () => {
    expect(codes(check(make({ hwVersion: 53 })))).toEqual(['HW_VERSION_MISMATCH']);
  });
  it('missing hw_version is rejected', () => {
    expect(codes(check(make({ hwVersion: null })))).toEqual(['HW_VERSION_MISMATCH']);
  });

  it('sd_req without 0xB8 is rejected', () => {
    expect(codes(check(make({ sdReq: [0xaf] })))).toEqual(['SD_REQ_MISSING']);
  });
  it('missing sd_req is rejected', () => {
    expect(codes(check(make({ sdReq: null })))).toEqual(['SD_REQ_MISSING']);
  });
  it('sd_req list that contains 0xB8 passes', () => {
    const r = check(make({ sdReq: [0xaf, 0xb8] }));
    expect(r.issues).toEqual([]);
    expect(r.init?.sdReq).toEqual([0xaf, 0xb8]);
  });
  it('unpacked sd_req encoding containing 0xB8 passes', () => {
    const r = check(make({ sdReqUnpacked: [0xb8] }));
    expect(r.issues).toEqual([]);
    expect(r.init?.sdReq).toEqual([0xb8]);
  });

  it.each([1, 2, 3, 4])('type=%i (not APPLICATION) is rejected', (t) => {
    expect(codes(check(make({ type: t })))).toEqual(['TYPE_NOT_APPLICATION']);
  });
  it('missing type is rejected', () => {
    expect(codes(check(make({ type: null })))).toEqual(['TYPE_NOT_APPLICATION']);
  });

  it('app_size != bin length is rejected', () => {
    expect(codes(check(make({ appSize: bin.length + 1 })))).toEqual(['APP_SIZE_MISMATCH']);
  });
  it('missing app_size is rejected', () => {
    expect(codes(check(make({ appSize: null })))).toEqual(['APP_SIZE_MISMATCH']);
  });

  it('hash stored big-endian (not reversed) is rejected', () => {
    const { sha256 } = require('@noble/hashes/sha2.js');
    expect(codes(check(make({ hashBytes: Uint8Array.from(sha256(bin)) })))).toEqual(['HASH_MISMATCH']);
  });
  it('hash_type other than SHA256(3) is rejected', () => {
    expect(codes(check(make({ hashType: 4 })))).toEqual(['HASH_TYPE_UNSUPPORTED']);
  });

  it('op_code other than INIT(1) is rejected', () => {
    expect(codes(check(make({}, { opCode: 0 })))).toEqual(['OPCODE_NOT_INIT']);
  });
  it('unsigned packet is rejected', () => {
    expect(codes(check(make({}, { unsigned: true })))).toEqual(['INIT_NOT_SIGNED']);
  });
  it('ED25519 signature type is rejected', () => {
    expect(codes(check(make({}, { sigType: 1 })))).toEqual(['SIGNATURE_TYPE_UNSUPPORTED']);
  });
  it('signature that is not 64 bytes is rejected', () => {
    expect(codes(check(make({}, { sigLength: 63 })))).toEqual(['SIGNATURE_INVALID']);
  });

  it('extra softdevice entry in manifest is rejected', () => {
    const manifest = {
      manifest: {
        application: { bin_file: 'app.bin', dat_file: 'app.dat' },
        softdevice: { bin_file: 'sd.bin', dat_file: 'sd.dat' },
      },
    };
    const zip = make({}, {}, { manifest, files: { 'sd.bin': fakeBin(16), 'sd.dat': fakeBin(16) } });
    expect(codes(check(zip))).toEqual(['NOT_APPLICATION_ONLY']);
  });
  it('bootloader-only manifest is rejected', () => {
    const manifest = { manifest: { bootloader: { bin_file: 'app.bin', dat_file: 'app.dat' } } };
    const r = check(make({}, {}, { manifest }));
    expect(r.ok).toBe(false);
    expect(codes(r)).toContain('NOT_APPLICATION_ONLY');
  });

  it('missing manifest.json is rejected', () => {
    expect(codes(check(make({}, {}, { manifest: null })))).toEqual(['MANIFEST_MISSING']);
  });
  it('invalid manifest JSON is rejected', () => {
    expect(codes(check(make({}, {}, { manifest: '{not json' })))).toEqual(['MANIFEST_INVALID']);
  });
  it('manifest pointing to a missing bin is rejected', () => {
    const manifest = { manifest: { application: { bin_file: 'nope.bin', dat_file: 'app.dat' } } };
    expect(codes(check(make({}, {}, { manifest })))).toEqual(['BIN_MISSING']);
  });
  it('manifest pointing to a missing dat is rejected', () => {
    const manifest = { manifest: { application: { bin_file: 'app.bin', dat_file: 'nope.dat' } } };
    expect(codes(check(make({}, {}, { manifest })))).toEqual(['DAT_MISSING']);
  });
  it('garbage init packet is rejected', () => {
    const zip = buildZip(bin, Uint8Array.from([0xff, 0xff, 0xff]));
    expect(codes(check(zip))).toEqual(['INIT_MALFORMED']);
  });
  it('non-zip input is rejected', () => {
    const r = check(Uint8Array.from([1, 2, 3, 4, 5]));
    expect(r.ok).toBe(false);
    expect(codes(r)).toEqual(['ZIP_INVALID']);
  });
});

describe('parseFileNameVersion (ACCEPTANCE §1.6: sw<主>.<次>_hw<主>.<次>)', () => {
  it.each([
    ['orangePro_dfu_sw3.5_hw1.1.zip', 3, 5, 1, 1],
    ['orangePro_dfu_sw3.4_hw1.1.zip', 3, 4, 1, 1],
    ['orangePro_dfu_sw3.3_hw1.1_20211126_2.zip', 3, 3, 1, 1],
    ['orangePro_dfu_sw3.2_hw1.1_20210930.zip', 3, 2, 1, 1],
    ['orangePro_dfu_sw1.0_hw2.6_20210622_test2.zip', 1, 0, 2, 6],
    ['x_sw3.10_hw1.1.zip', 3, 10, 1, 1],
  ])('%s', (name, a, b, c, d) => {
    expect(parseFileNameVersion(name)).toEqual({ sw: { major: a, minor: b }, hw: { major: c, minor: d } });
  });
  it.each(['firmware.zip', 'orangePro_dfu_sw3.4.zip', 'sw3.4hw1.1.zip', 'sw3_hw1.1.zip', ''])(
    '%p → null (未知版本)',
    (name) => {
      expect(parseFileNameVersion(name)).toBeNull();
    },
  );
});

describe('round 1: zip / init hardening', () => {
  const bin = fakeBin();
  const check = (zip: Uint8Array) => verifyDfuPackage(zip, { publicKeyHex: TEST_KEY });
  const manifest = strToU8(JSON.stringify({ manifest: { application: { bin_file: 'app.bin', dat_file: 'app.dat' } } }));
  const goodDat = buildDat(buildInit(bin));

  it('positive control: raw zip writer produces an accepted package', () => {
    const r = check(buildRawZip([['manifest.json', manifest], ['app.bin', bin], ['app.dat', goodDat]]));
    expect(r.issues).toEqual([]);
  });
  it('duplicate entry names (second app.bin tampered) are rejected', () => {
    const evil = Uint8Array.from(bin);
    evil[10] ^= 0xff;
    const zip = buildRawZip([['manifest.json', manifest], ['app.bin', bin], ['app.dat', goodDat], ['app.bin', evil]]);
    expect(codes(check(zip))).toEqual(['ZIP_DUPLICATE_ENTRY']);
  });
  it('duplicate entry names with identical content are still rejected', () => {
    const zip = buildRawZip([['manifest.json', manifest], ['app.bin', bin], ['app.dat', goodDat], ['app.dat', goodDat]]);
    expect(codes(check(zip))).toEqual(['ZIP_DUPLICATE_ENTRY']);
  });
  it('Packet with both command(1) and signed_command(2) is rejected', () => {
    const zip = buildZip(bin, buildDat(buildInit(bin), { alsoUnsigned: true }));
    expect(codes(check(zip))).toEqual(['INIT_AMBIGUOUS']);
  });
  it('non-zero sd_size is rejected', () => {
    expect(codes(check(buildZip(bin, buildDat(buildInit(bin, { sdSize: 4096 })))))).toEqual(['INIT_SIZE_FIELDS_INVALID']);
  });
  it('non-zero bl_size is rejected', () => {
    expect(codes(check(buildZip(bin, buildDat(buildInit(bin, { blSize: 4096 })))))).toEqual(['INIT_SIZE_FIELDS_INVALID']);
  });
});
