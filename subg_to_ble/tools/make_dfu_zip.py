#!/usr/bin/env python3
"""Build and verify Nordic Secure DFU v2 signed application zip packages
for OrangeLink Pro (nRF52810 / S112) without external nrfutil dependency.
"""
import argparse
import hashlib
import io
import json
import re
import zipfile

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import (
    decode_dss_signature,
    encode_dss_signature,
)


def encode_varint(val: int) -> bytes:
    out = bytearray()
    while True:
        b = val & 0x7F
        val >>= 7
        if val:
            out.append(b | 0x80)
        else:
            out.append(b)
            break
    return bytes(out)


def decode_varint(buf: bytes, pos: int):
    val = 0
    shift = 0
    while True:
        b = buf[pos]
        pos += 1
        val |= (b & 0x7F) << shift
        if not (b & 0x80):
            return val, pos
        shift += 7


def pb_field_varint(field_num: int, val: int) -> bytes:
    return encode_varint((field_num << 3) | 0) + encode_varint(val)


def pb_field_bytes(field_num: int, data: bytes) -> bytes:
    return encode_varint((field_num << 3) | 2) + encode_varint(len(data)) + data


def parse_pb_fields(buf: bytes):
    pos = 0
    fields = []
    while pos < len(buf):
        tag, pos = decode_varint(buf, pos)
        field_num = tag >> 3
        wire_type = tag & 0x07
        if wire_type == 0:
            val, pos = decode_varint(buf, pos)
            fields.append((field_num, wire_type, val))
        elif wire_type == 2:
            ln, pos = decode_varint(buf, pos)
            fields.append((field_num, wire_type, buf[pos : pos + ln]))
            pos += ln
        else:
            raise ValueError(f"Unsupported protobuf wire type {wire_type}")
    return fields


def load_public_key_from_c(path: str) -> ec.EllipticCurvePublicKey:
    text = open(path, "r", encoding="utf-8").read()
    m = re.search(r"pk\s*\[\s*64\s*\]\s*=\s*\{([^}]+)\}", text)
    if not m:
        raise ValueError(f"Could not find pk[64] in {path}")
    hex_bytes = [int(x, 16) for x in re.findall(r"0x[0-9a-fA-F]{2}", m.group(1))]
    if len(hex_bytes) != 64:
        raise ValueError(f"Expected 64 key bytes in {path}, got {len(hex_bytes)}")
    qx = int.from_bytes(bytes(hex_bytes[:32]), "little")
    qy = int.from_bytes(bytes(hex_bytes[32:]), "little")
    return ec.EllipticCurvePublicNumbers(qx, qy, ec.SECP256R1()).public_key()


def build_init_command(
    app_bin: bytes, hw_version: int, sd_req: int, fw_version: int
):
    digest_le = hashlib.sha256(app_bin).digest()[::-1]
    hash_msg = pb_field_varint(1, 3) + pb_field_bytes(2, digest_le)  # SHA256 = 3
    boot_val = pb_field_varint(1, 1) + pb_field_bytes(2, b"")  # VALIDATE_GENERATED_CRC = 1
    init_msg = (
        pb_field_varint(1, fw_version)
        + pb_field_varint(2, hw_version)
        + pb_field_bytes(3, encode_varint(sd_req))
        + pb_field_varint(4, 0)  # APPLICATION = 0
        + pb_field_varint(5, 0)  # sd_size
        + pb_field_varint(6, 0)  # bl_size
        + pb_field_varint(7, len(app_bin))  # app_size
        + pb_field_bytes(8, hash_msg)
        + pb_field_varint(9, 0)  # is_debug = false
        + pb_field_bytes(10, boot_val)  # boot_validation
    )
    cmd_msg = pb_field_varint(1, 1) + pb_field_bytes(2, init_msg)  # Command.op_code = INIT (1)
    return cmd_msg, init_msg


def build_signed_packet(cmd_bytes: bytes, init_bytes: bytes, priv_key) -> bytes:
    # Nordic nrfutil / bootloader signs the serialized InitCommand (Command.init), NOT outer Command.
    der_sig = priv_key.sign(init_bytes, ec.ECDSA(hashes.SHA256()))
    r, s = decode_dss_signature(der_sig)
    sig_le = r.to_bytes(32, "little") + s.to_bytes(32, "little")
    signed_cmd = (
        pb_field_bytes(1, cmd_bytes)
        + pb_field_varint(2, 0)  # ECDSA_P256_SHA256 = 0
        + pb_field_bytes(3, sig_le)
    )
    return pb_field_bytes(2, signed_cmd)  # Packet.signed_command


def verify_dfu_zip(zip_bytes: bytes, pub_key: ec.EllipticCurvePublicKey, label: str):
    zf = zipfile.ZipFile(io.BytesIO(zip_bytes))
    manifest = json.loads(zf.read("manifest.json").decode("utf-8"))
    app_entry = manifest["manifest"]["application"]
    app_bin = zf.read(app_entry["bin_file"])
    app_dat = zf.read(app_entry["dat_file"])

    pkt_fields = dict((f, v) for f, _, v in parse_pb_fields(app_dat))
    signed_cmd = pkt_fields[2]
    sc_fields = dict((f, v) for f, _, v in parse_pb_fields(signed_cmd))
    cmd_bytes = sc_fields[1]
    sig_type = sc_fields[2]
    sig_le = sc_fields[3]
    if sig_type != 0 or len(sig_le) != 64:
        raise AssertionError(f"{label}: invalid signature_type={sig_type}, len={len(sig_le)}")

    cmd_fields = dict((f, v) for f, _, v in parse_pb_fields(cmd_bytes))
    init_bytes = cmd_fields[2]
    r = int.from_bytes(sig_le[:32], "little")
    s = int.from_bytes(sig_le[32:], "little")
    der_sig = encode_dss_signature(r, s)
    pub_key.verify(der_sig, init_bytes, ec.ECDSA(hashes.SHA256()))

    init_fields = dict((f, v) for f, _, v in parse_pb_fields(init_bytes))
    fw_ver = init_fields[1]
    hw_ver = init_fields[2]
    sd_req_raw = init_fields[3]
    sd_req, _ = decode_varint(sd_req_raw, 0)
    app_size = init_fields[7]
    hash_fields = dict((f, v) for f, _, v in parse_pb_fields(init_fields[8]))
    hash_type = hash_fields[1]
    hash_le = hash_fields[2]

    expected_hash_le = hashlib.sha256(app_bin).digest()[::-1]
    assert app_size == len(app_bin), f"{label}: app_size mismatch {app_size} != {len(app_bin)}"
    assert hash_type == 3 and hash_le == expected_hash_le, f"{label}: SHA256 mismatch"

    print(
        f"VERIFIED [{label}]: fw={fw_ver} (0x{fw_ver:02X}), hw={hw_ver}, "
        f"sd_req=0x{sd_req:02X}, app_size={app_size}, sha256=OK, ecdsa_p256=OK"
    )
    return cmd_bytes, app_dat, app_bin


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--bin", help="Path to input app.bin")
    p.add_argument("--key", help="Path to PEM private key (read-only)")
    p.add_argument("--out", help="Path to output DFU zip")
    p.add_argument("--pubkey", required=True, help="Path to public_key_xh5102.c")
    p.add_argument("--verify", help="Verify an existing DFU zip")
    p.add_argument("--hw-version", type=lambda x: int(x, 0), default=52)
    p.add_argument("--sd-req", type=lambda x: int(x, 0), default=0xB8)
    p.add_argument("--app-version", type=lambda x: int(x, 0), default=0xFF)
    args = p.parse_args()

    pub_key = load_public_key_from_c(args.pubkey)

    if args.verify:
        with open(args.verify, "rb") as f:
            verify_dfu_zip(f.read(), pub_key, args.verify)

    if args.bin and args.key and args.out:
        app_bin = open(args.bin, "rb").read()
        priv_key = serialization.load_pem_private_key(
            open(args.key, "rb").read(), password=None
        )
        cmd_bytes, init_bytes = build_init_command(app_bin, args.hw_version, args.sd_req, args.app_version)
        app_dat = build_signed_packet(cmd_bytes, init_bytes, priv_key)
        manifest = {
            "manifest": {
                "application": {
                    "bin_file": "app.bin",
                    "dat_file": "app.dat",
                }
            }
        }
        with zipfile.ZipFile(args.out, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("manifest.json", json.dumps(manifest, indent=4))
            zf.writestr("app.bin", app_bin)
            zf.writestr("app.dat", app_dat)
        with open(args.out, "rb") as f:
            verify_dfu_zip(f.read(), pub_key, args.out)


if __name__ == "__main__":
    main()
