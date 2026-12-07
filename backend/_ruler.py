"""Print raw page bytes with an index ruler for the reference DB."""
import struct
from pathlib import Path

DATA = Path(__file__).resolve().parent / "data"

for label, name, pgnos in (
    ("reference", "_reference.db", (2,)),
    ("corrupt", "infrasphere.db", (18, 32)),
):
    raw = (DATA / name).read_bytes()
    PS = 4096
    for pgno in pgnos:
        page = raw[(pgno - 1) * PS:pgno * PS]
        print("=" * 78)
        print(f"{label} page {pgno}  (type byte {page[0]:#04x})")
        for i in range(0, 128, 16):
            row = page[i:i + 16]
            print(f"  {i:3d}: " + " ".join(f"{b:02x}" for b in row)
                  + "   " + "".join(chr(b) if 32 <= b < 127 else "." for b in row))
        # Interpret under the standard layout
        print("  -> standard layout:")
        print("     type          ", page[0])
        print("     first_freeblock", struct.unpack(">H", page[1:3])[0])
        print("     n_cells       ", struct.unpack(">H", page[3:5])[0])
        print("     cell_content  ", struct.unpack(">H", page[5:7])[0])
        print("     frag          ", page[7])
        print("     right_child   ", struct.unpack(">I", page[8:12])[0])
