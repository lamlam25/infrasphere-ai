"""Byte-level trace of one leaf-table cell to find the record boundary."""
import struct
from pathlib import Path

DATA = Path(__file__).resolve().parent / "data"
raw = (DATA / "infrasphere.db").read_bytes()
PS = 4096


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


def trace(pgno):
    page = raw[(pgno - 1) * PS:pgno * PS]
    ptype = page[0]
    ncell = struct.unpack(">H", page[3:5])[0]
    content = struct.unpack(">H", page[5:7])[0]
    print(f"page {pgno}: type={ptype:#04x} ncell={ncell} content_start={content}")
    ptrs = [struct.unpack(">H", page[8 + 2 * i:10 + 2 * i])[0] for i in range(ncell)]
    print("pointers:", ptrs[:6])
    for off in ptrs[:2]:
        size, p1 = read_varint(page, off)
        rowid, p2 = read_varint(page, p1)
        print(f"\n  cell@{off}: payload_size={size} (varint bytes {page[off:p1].hex()}) "
              f"rowid={rowid} (varint bytes {page[p1:p2].hex()})")
        print(f"    payload starts at {p2}: {page[p2:p2+40].hex(' ')}")
        print(f"    ascii: {page[p2:p2+40]!r}")
        hs, hpos = read_varint(page, p2)
        print(f"    record header size = {hs} (varint {page[p2:hpos].hex()})")
        serials = []
        while hpos < p2 + hs:
            s, hpos = read_varint(page, hpos)
            serials.append(s)
        print(f"    serials ({len(serials)}): {serials}")
        print(f"    header bytes: {page[p2:p2+hs].hex(' ')}")


trace(13)
