"""Inspect unattributed rows to identify their tables."""
import pickle
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

DATA = Path(__file__).resolve().parent / "data"
with open(DATA / "rows.pkl", "rb") as fh:
    blob = pickle.load(fh)

model_cols = blob["model_cols"]
unassigned = blob["unassigned"]

by_len = defaultdict(list)
for pgno, values in unassigned:
    by_len[len(values)].append((pgno, values))

for n in sorted(by_len):
    print("=" * 70)
    print(f"column count {n}: {len(by_len[n])} rows")
    # which model tables have this many columns?
    print("  model tables:",
          [t for t, c in model_cols.items() if len(c) == n])
    for pgno, values in by_len[n][:2]:
        print(f"  page {pgno}:")
        for i, v in enumerate(values):
            s = repr(v)
            if len(s) > 90:
                s = s[:90] + "..."
            print(f"    [{i}] {s}")
