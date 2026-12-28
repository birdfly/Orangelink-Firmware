#!/usr/bin/env python3
"""Static worst-case stack depth estimate for build/app.elf.

Inputs: clang -fstack-usage .su files (per-function static frame) and the direct call graph from
`llvm-objdump -d` (bl / b.w / b tail calls). Function-pointer dispatch is not visible in the
disassembly, so it is added from two sources:
  * the nrf_sdh observer tables in the ELF (.sdh_*_observers: {handler, context} pairs), and
  * explicit --edge CALLER:CALLEE arguments for the remaining callbacks.

This is an estimate (assembly/naked functions count as 0 B, recursion is cut), not a proof.
Usage:
  stack_depth.py --elf build/app.elf --objdump <llvm-objdump> --readelf <llvm-readelf> \
      --su-dir build/obj --root main --root SWI2_IRQHandler --edge a:b ...
"""
import argparse
import collections
import os
import re
import struct
import subprocess
import sys

FUNC_RE = re.compile(r'^([0-9a-f]+) <([^>]+)>:$')
CALL_RE = re.compile(r'\t(bl|b\.w|b|blx)\s+0x[0-9a-f]+ <([^>+]+)>')


def load_su(su_dir):
    frames = collections.defaultdict(int)
    for root, _, files in os.walk(su_dir):
        for name in files:
            if not name.endswith('.su'):
                continue
            with open(os.path.join(root, name)) as fh:
                for line in fh:
                    parts = line.rstrip('\n').split('\t')
                    if len(parts) < 2:
                        continue
                    func = parts[0].rsplit(':', 1)[-1]
                    frames[func] = max(frames[func], int(parts[1]))
    return frames


def load_calls(objdump, elf):
    out = subprocess.run([objdump, '-d', '--no-show-raw-insn', elf], capture_output=True, text=True, check=True).stdout
    calls = collections.defaultdict(set)
    addr_to_func = {}
    cur = None
    for line in out.splitlines():
        m = FUNC_RE.match(line)
        if m:
            cur = m.group(2)
            addr_to_func[int(m.group(1), 16)] = cur
            continue
        if cur is None:
            continue
        c = CALL_RE.search(line)
        if c and c.group(2) != cur:
            calls[cur].add(c.group(2))
    return calls, addr_to_func


def observer_edges(readelf, elf, addr_to_func):
    """nrf_sdh observer tables: pairs of {handler, context} words."""
    hexdump = subprocess.run([readelf, '-x', '.sdh_ble_observers', '-x', '.sdh_soc_observers',
                              '-x', '.sdh_stack_observers', elf], capture_output=True, text=True).stdout
    edges = []
    section = None
    words = collections.defaultdict(list)
    for line in hexdump.splitlines():
        m = re.search(r"Hex dump of section '([^']+)'", line)
        if m:
            section = m.group(1)
            continue
        m = re.match(r'\s*0x[0-9a-f]+ ((?:[0-9a-f]{8} ?){1,4})', line)
        if m and section:
            for w in m.group(1).split():
                words[section].append(struct.unpack('<I', bytes.fromhex(w))[0])
    poller = {'.sdh_ble_observers': 'nrf_sdh_ble_evts_poll',
              '.sdh_soc_observers': 'nrf_sdh_soc_evts_poll',
              '.sdh_stack_observers': 'nrf_sdh_evts_poll'}
    for sec, ws in words.items():
        for handler in ws[0::2]:
            fn = addr_to_func.get(handler & ~1)
            if fn:
                edges.append((poller[sec], fn))
    return edges


def worst(func, frames, calls, memo, stack):
    if func in memo:
        return memo[func]
    if func in stack:
        return (0, [func + ' (recursion cut)'])
    stack.add(func)
    best = (0, [])
    for callee in calls.get(func, ()):
        depth, path = worst(callee, frames, calls, memo, stack)
        if depth > best[0]:
            best = (depth, path)
    stack.discard(func)
    result = (frames.get(func, 0) + best[0], [f'{func}({frames.get(func, 0)})'] + best[1])
    memo[func] = result
    return result


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--elf', required=True)
    ap.add_argument('--objdump', required=True)
    ap.add_argument('--readelf', required=True)
    ap.add_argument('--su-dir', required=True)
    ap.add_argument('--root', action='append', default=[])
    ap.add_argument('--edge', action='append', default=[])
    args = ap.parse_args()

    frames = load_su(args.su_dir)
    calls, addr_to_func = load_calls(args.objdump, args.elf)
    for a, b in observer_edges(args.readelf, args.elf, addr_to_func):
        calls[a].add(b)
    for e in args.edge:
        a, b = e.split(':', 1)
        calls[a].add(b)

    memo = {}
    for root in args.root:
        depth, path = worst(root, frames, calls, memo, set())
        print(f'{root}: {depth} B')
        print('    ' + ' -> '.join(path))
    return 0


if __name__ == '__main__':
    sys.exit(main())
