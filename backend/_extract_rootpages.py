"""Extract the sqlite_schema rows (with rootpage) that survived in the spill."""
import pickle
import re
import sys
from pathlib import Path

DATA = Path(__file__).resolve().parent / "data"

with open(DATA / "rows.pkl", "rb") as fh:
    blob = pickle.load(fh)

unassigned = blob["unassigned"]

schema_rows = []
for pgno, values in unassigned:
    if len(values) != 5:
        continue
    kind, name, tbl_name, rootpage, sql = values
    if kind in ("table", "index") and isinstance(name, str):
        schema_rows.append((kind, name, tbl_name, rootpage, sql))

print(f"sqlite_schema rows recovered: {len(schema_rows)}\n")
for kind, name, tbl, rootpage, sql in sorted(schema_rows, key=lambda r: (r[0], r[1])):
    first = (sql or "")[:70].replace("\n", " ")
    print(f"  {kind:6} {name:40} table={tbl:32} rootpage={rootpage}")
    print(f"         sql: {first}...")

tables = [(n, r) for k, n, t, r, s in schema_rows if k == "table"]
print(f"\n{len(tables)} tables with root pages:")
for name, root in sorted(tables, key=lambda x: x[1]):
    print(f"  {name:40} rootpage={root}")

import json
out = {name: root for name, root in tables}
Path(DATA / "rootpages.json").write_text(json.dumps(out, indent=2))
print("\nwrote rootpages.json")
