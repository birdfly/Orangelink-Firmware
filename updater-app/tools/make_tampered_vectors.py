#!/usr/bin/env python3
"""Derive tampered DFU packages from the real signed 3.4 vector (no private key needed).

Outputs (into updater-app/test-vectors/):
  tampered_bin_sw3.4_hw1.1.zip  -- one byte of app.bin flipped (init/signature untouched)
  tampered_sig_sw3.4_hw1.1.zip  -- one byte of the 64-byte ECDSA signature in app.dat flipped

Both MUST be rejected by the reference verifier
(subg_to_ble/tools/make_dfu_zip.py --verify) and by the app.
"""
import os
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
VEC = os.path.join(HERE, "..", "test-vectors")
SRC = os.path.join(VEC, "orangePro_dfu_sw3.4_hw1.1.zip")

# Fixed offsets so the vectors are reproducible.
BIN_FLIP_OFFSET = 0x100
# app.dat layout (verified from the real file): signature is the trailing 64 bytes.
SIG_FLIP_FROM_END = 10


def rewrite(dst, mutate):
    with zipfile.ZipFile(SRC) as zin:
        entries = {n: zin.read(n) for n in zin.namelist()}
    mutate(entries)
    with zipfile.ZipFile(dst, "w", compression=zipfile.ZIP_DEFLATED) as zout:
        for name in ("manifest.json", "app.bin", "app.dat"):
            info = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            zout.writestr(info, entries[name])


def flip_bin(entries):
    b = bytearray(entries["app.bin"])
    b[BIN_FLIP_OFFSET] ^= 0x01
    entries["app.bin"] = bytes(b)


def flip_sig(entries):
    d = bytearray(entries["app.dat"])
    d[len(d) - SIG_FLIP_FROM_END] ^= 0x01
    entries["app.dat"] = bytes(d)


if __name__ == "__main__":
    rewrite(os.path.join(VEC, "tampered_bin_sw3.4_hw1.1.zip"), flip_bin)
    rewrite(os.path.join(VEC, "tampered_sig_sw3.4_hw1.1.zip"), flip_sig)
    print("wrote tampered_bin_sw3.4_hw1.1.zip, tampered_sig_sw3.4_hw1.1.zip")
