"""Probe the header-patched copy to see how far SQLite can read it."""
import sqlite3
import struct
from pathlib import Path

DATA = Path(__file__).resolve().parent / "data"
PATCHED = DATA / "patched.db"

# Also build a copy whose page 1 b-tree area is blanked so SQLite
# reports an empty schema instead of choking on garbage.
BLANK = DATA / "patched_blank1.db"

raw = bytearray(PATCHED.read_bytes())
# Page 1: type 5 (table leaf), freeblock 0, ncells 0, content start 4096.
page1 = bytearray(4096)
page1[0] = 0x05
struct.pack_into(">H", page1, 3, 0)      # ncells = 0
struct.pack_into(">H", page1, 5, 4096)   # cell content area start
raw[0:4096] = page1
BLANK.write_bytes(bytes(raw))

for label, path in (("patched", PATCHED), ("patched+blank page1", BLANK)):
    print("=" * 60)
    print(label, path)
    con = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    for pragma in ("page_size", "page_count", "freelist_count", "encoding"):
        try:
            print(" ", pragma, con.execute(f"PRAGMA {pragma}").fetchall())
        except Exception as exc:  # pragma: no cover - diagnostics
            print(" ", pragma, "ERR", exc)
    try:
        rows = con.execute(
            "select type, name, rootpage from sqlite_master"
        ).fetchall()
        print("  master rows:", len(rows))
        for row in rows[:30]:
            print("   ", row)
    except Exception as exc:
        print("  master ERR", exc)
    con.close()
