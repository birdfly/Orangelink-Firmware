/// <reference types="jest" />
/// <reference types="node" />
/** Ground truth: firmware source file, ACCEPTANCE pin, Node's Buffer/crypto as independent oracles. */
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { XH5102_PUBLIC_KEY_HEX } from '../constants';
import { BUNDLED_FIRMWARE } from '../bundledFirmware';
import { base64Decode, base64Encode, bytesToHex, hexToBytes } from '../bytes';

describe('constants vs sources', () => {
  it('xh5102 public key equals pk[64] in public_key_xh5102.c', () => {
    const c = fs.readFileSync(
      path.join(__dirname, '../../../../subg_to_ble/project/boot/src/public_key_xh5102.c'),
      'utf8',
    );
    const body = /pk\s*\[\s*64\s*\]\s*=\s*\{([^}]+)\}/.exec(c)![1];
    const hex = (body.match(/0x[0-9a-fA-F]{2}/g) ?? []).map((x) => x.slice(2).toLowerCase()).join('');
    expect(hex.length).toBe(128);
    expect(XH5102_PUBLIC_KEY_HEX).toBe(hex);
  });

  it('bundled firmware file hash equals the ACCEPTANCE pin', () => {
    const pin = 'bef633d865d80d220ea9770c56e454aa531cc91c2db5b792c93987fadff5da55';
    const file = fs.readFileSync(path.join(__dirname, '../../../assets/firmware', BUNDLED_FIRMWARE.fileName));
    expect(crypto.createHash('sha256').update(file).digest('hex')).toBe(pin);
    expect(BUNDLED_FIRMWARE.sha256).toBe(pin);
    expect(BUNDLED_FIRMWARE.version).toEqual({ major: 3, minor: 5 });
    expect(BUNDLED_FIRMWARE.hw).toEqual({ major: 1, minor: 1 });
  });
});

describe('bytes helpers vs Node Buffer', () => {
  it.each([[[]], [[0]], [[0xff, 0xfe]], [[1, 2, 3]], [[0xaa, 0xbb, 0x09, 0xcc]]])('%j', (arr) => {
    const u = Uint8Array.from(arr);
    const b64 = Buffer.from(u).toString('base64');
    expect(base64Encode(u)).toBe(b64);
    expect(Array.from(base64Decode(b64))).toEqual(arr);
    expect(bytesToHex(u)).toBe(Buffer.from(u).toString('hex'));
    expect(Array.from(hexToBytes(Buffer.from(u).toString('hex')))).toEqual(arr);
  });
});
