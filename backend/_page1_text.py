"""Dump every surviving printable run from page 1 so the original DDL can be read."""
from pathlib import Path

DATA = Path(__file__).resolve().parent / "data"
raw = (DATA / "infrasphere.db").read_bytes()
page1 = raw[:4096]

PRINTABLE = set(range(32, 127)) | {9, 10, 13}
runs = []
start = None
for i, byte in enumerate(page1):
    if byte in PRINTABLE:
        if start is None:
            start = i
    else:
        if start is not None:
            runs.append((start, page1[start:i].decode("latin-1")))
        start = None
if start is not None:
    runs.append((start, page1[start:].decode("latin-1")))

print(f"{len(runs)} printable runs on page 1\n")
for offset, text in runs:
    print(f"--- offset {offset} len {len(text)}")
    print(text)
    print()
