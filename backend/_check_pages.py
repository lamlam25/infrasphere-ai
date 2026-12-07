"""Validate record decoding: check body length arithmetic per record."""
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from _salvage_db import (  # noqa: E402
    LEAF_TABLE, PAGE_SIZE, cell_pointers, extract_payload, page_bytes,
)

DATA = Path(__file__).resolve().parent / "data"
raw = (DATA / "infrasphere.db").read_bytes()


def read_varint(buf, pos):
    value = 0
    for i in range(9):
        byte = buf[pos + i]
        if i == 8:
            return (value << 8) | byte, pos + 9
        value = (value << 7) | (byte & 0x7F)
        if not byte & 0x80:
            return value, pos + i + 1
    return value, pos + 9


FIXED = {1: 1, 2: 2, 3: 3, 4: 4, 5: 6, 6: 8, 7: 8, 8: 0, 9: 0}


def serial_lengths(payload):
    header_size, pos = read_varint(payload, 0)
    serials = []
    while pos < header_size:
        s, pos = read_varint(payload, pos)
        serials.append(s)
    widths = []
    for s in serials:
        if s == 0:
            widths.append(0)
        elif s < 12:
            widths.append(FIXED[s])
        else:
            widths.append((s - 12) // 2)
    return header_size, serials, widths, sum(widths)


checked = 0
mismatch = 0
examples = []
for pgno in range(1, len(raw) // PAGE_SIZE + 1):
    page = page_bytes(raw, pgno)
    if len(page) < PAGE_SIZE or page[0] != LEAF_TABLE:
        continue
    for off in cell_pointers(page):
        if off < 8 or off >= PAGE_SIZE:
            continue
        payload, rowid = extract_payload(raw, pgno, off, has_rowid=True)
        if payload is None:
            continue
        checked += 1
        hs, serials, widths, total = serial_lengths(payload)
        expected = len(payload) - hs
        if total != expected:
            mismatch += 1
            if len(examples) < 8:
                examples.append((pgno, off, rowid, len(payload), hs, serials,
                                 widths, total, expected, payload))

print(f"checked {checked} records, {mismatch} with body-length mismatch")
for pgno, off, rowid, plen, hs, serials, widths, total, expected, payload in examples:
    print(f"\npage {pgno} cell {off} rowid {rowid}: payload={plen} header={hs} "
          f"sum={total} expected={expected} diff={total - expected}")
    print(f"  serials: {serials}")
    print(f"  widths: {widths}")
    print(f"  body: {payload[hs:hs+60].hex(' ')}")
