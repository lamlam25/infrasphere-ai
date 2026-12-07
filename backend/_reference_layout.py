"""Reference byte layout for a SQLite table-leaf page, to validate the parser."""
import sqlite3
import struct
from pathlib import Path

OUT = Path(__file__).resolve().parent / "data" / "_reference.db"
if OUT.exists():
    OUT.unlink()

con = sqlite3.connect(OUT)
con.execute(
    """CREATE TABLE sample (
        id INTEGER PRIMARY KEY,
        code TEXT NOT NULL,
        name TEXT,
        amount REAL,
        count INTEGER,
        blob_col BLOB,
        flag BOOLEAN,
        ts TEXT
    )"""
)
rows = [
    (1, "RUN-1F8783INC-0041", "response_agent", 12.5, 300, b"\x01\x02", 1,
     "2026-11-19 17:41:03.966036"),
    (2, "RUN-EC00B5INC-0041", "triage_agent", 0.25, 7, None, 0, None),
]
con.executemany("INSERT INTO sample VALUES (?,?,?,?,?,?,?,?)", rows)
con.commit()
con.close()

raw = OUT.read_bytes()
PS = 4096
page_count = struct.unpack(">I", raw[28:32])[0]
print("reference db pages:", page_count)

for pgno in range(1, page_count + 1):
    page = raw[(pgno - 1) * PS:pgno * PS]
    ptype = page[0]
    print(f"\n--- page {pgno} type {ptype}")
    if ptype in (5, 13, 2, 10):
        ncell = struct.unpack(">H", page[3:5])[0]
        content = struct.unpack(">H", page[5:7])[0]
        hlen = 8 if ptype in (5, 10) else 12
        print(f"    ncells={ncell} content_start={content} header_len={hlen}")
        for i in range(ncell):
            off = hlen + 2 * i
            ptr = struct.unpack(">H", page[off:off + 2])[0]
            print(f"    ptr[{i}] = {ptr}")
            print(f"      bytes: {page[ptr:ptr+40].hex(' ')}")
