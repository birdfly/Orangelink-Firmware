#!/usr/bin/env python3
"""Empirically determine which byte range the vendor ECDSA signature covers (InitCommand vs Command).
Run from repo root: python3 -B updater-app/tools/probe_signed_range.py"""
import sys, zipfile, json, io, hashlib
sys.path.insert(0, 'subg_to_ble/tools')
import make_dfu_zip as m
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature
from cryptography.exceptions import InvalidSignature
pk = m.load_public_key_from_c('subg_to_ble/project/boot/src/public_key_xh5102.c')
import glob
for f in sorted(glob.glob('updater-app/test-vectors/orangePro_*.zip')):
    zf = zipfile.ZipFile(f)
    print('==', f, zf.namelist())
    man = json.loads(zf.read('manifest.json'))
    print('manifest', json.dumps(man))
    app = man['manifest']['application']
    dat = zf.read(app['dat_file']); b = zf.read(app['bin_file'])
    print('dat len', len(dat), dat.hex())
    pkt = m.parse_pb_fields(dat); print('pkt fields', [(x[0],x[1]) for x in pkt])
    sc = m.parse_pb_fields(dict((a,c) for a,_,c in pkt)[2]); print('sc fields', [(x[0],x[1], x[2] if x[1]==0 else len(x[2])) for x in sc])
    scd = dict((a,c) for a,_,c in sc)
    cmd = scd[1]; sig = scd[3]
    cf = m.parse_pb_fields(cmd); print('cmd fields', [(x[0],x[1], x[2] if x[1]==0 else len(x[2])) for x in cf])
    init = dict((a,c) for a,_,c in cf)[2]
    inf = m.parse_pb_fields(init); print('init fields', [(x[0],x[1], x[2] if x[1]==0 else x[2].hex()) for x in inf])
    r = int.from_bytes(sig[:32],'little'); s=int.from_bytes(sig[32:],'little')
    der = encode_dss_signature(r,s)
    for name, data in [('InitCommand', init), ('Command', cmd)]:
        try: pk.verify(der, data, ec.ECDSA(hashes.SHA256())); print('  sig over', name, 'OK')
        except InvalidSignature: print('  sig over', name, 'FAIL')
    # big-endian sig interpretation
    r2 = int.from_bytes(sig[:32],'big'); s2=int.from_bytes(sig[32:],'big')
    for name, data in [('InitCommand', init), ('Command', cmd)]:
        try: pk.verify(encode_dss_signature(r2,s2), data, ec.ECDSA(hashes.SHA256())); print('  BE sig over', name, 'OK')
        except Exception as e: print('  BE sig over', name, 'FAIL')
    print('bin len', len(b), 'sha256', hashlib.sha256(b).hexdigest(), 'cmd hex', cmd.hex())
