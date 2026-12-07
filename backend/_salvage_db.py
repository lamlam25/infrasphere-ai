"""Rebuild the corrupted InfraSphere SQLite database from decoded b-tree pages.

Approach
--------
The original database's page 1 was overwritten by a foreign Fortran abort
dump, which destroyed the sqlite_schema b-tree but left the schema *rows*
recoverable (they spilled onto later pages).  From those rows we recover,
for every table:

  * the authoritative on-disk CREATE TABLE statement, and
  * the table's root page.

From each root page we walk the table b-tree (interior pages 0x05 and
leaf pages 0x0d), decode every row record, and re-insert the rows into a
fresh database created from the SQLAlchemy models.
"""
from __future__ import annotations

import json
import re
import sqlite3
import struct
import sys
from collections import Counter, defaultdict
from pathlib import Path

BACKEND = Path(__file__).resolve().parent
DATA = BACKEND / "data"
SRC = DATA / "infrasphere.db"
OUT = DATA / "recovered.db"

PAGE_SIZE = 4096
LEAF_TABLE = 0x0D
INTERIOR_TABLE = 0x05
LEAF_INDEX = 0x0A
INTERIOR_INDEX = 0x02

sys.path.insert(0, str(BACKEND))


# ---------------------------------------------------------------------------
# low-level SQLite b-tree helpers
# ---------------------------------------------------------------------------

def read_varint(buf: bytes, pos: int) -> tuple[int, int]:
    value = 0
    for i in range(9):
        byte = buf[pos + i]
        if i == 8:
            return (value << 8) | byte, pos + 9
        value = (value << 7) | (byte & 0x7F)
        if not byte & 0x80:
            return value, pos + i + 1
    return value, pos + 9


def read_svarint(buf: bytes, pos: int) -> tuple[int, int]:
    value, pos = read_varint(buf, pos)
    if value >= 1 << 63:
        value -= 1 << 64
    return value, pos


FIXED_WIDTH = {1: 1, 2: 2, 3: 3, 4: 4, 5: 6, 6: 8, 7: 8, 8: 0, 9: 0}


def page_bytes(raw: bytes, pgno: int) -> bytes:
    base = (pgno - 1) * PAGE_SIZE
    return raw[base:base + PAGE_SIZE]


def cell_pointers(page: bytes) -> list[int]:
    ptype = page[0]
    ncell = struct.unpack(">H", page[3:5])[0]
    header_len = 12 if ptype in (INTERIOR_INDEX, INTERIOR_TABLE) else 8
    ptrs = []
    for i in range(ncell):
        off = header_len + 2 * i
        if off + 2 > PAGE_SIZE:
            break
        ptrs.append(struct.unpack(">H", page[off:off + 2])[0])
    return ptrs


def local_payload_size(total: int) -> int:
    max_local = PAGE_SIZE - 35
    if total <= max_local:
        return total
    min_local = ((max_local - 12) * 32 // 255) - 23
    surplus = min_local + (total - min_local) % (PAGE_SIZE - 4)
    return surplus if surplus <= max_local else min_local


def extract_payload(raw: bytes, pgno: int, offset: int):
    page = page_bytes(raw, pgno)
    size, pos = read_varint(page, offset)
    rowid, pos = read_svarint(page, pos)

    local = local_payload_size(size)
    if pos + local > PAGE_SIZE:
        return None, rowid
    payload = bytearray(page[pos:pos + local])

    if local < size:
        if pos + local + 4 > PAGE_SIZE:
            return None, rowid
        ovfl = struct.unpack(">I", page[pos + local:pos + local + 4])[0]
        remaining = size - local
        guard = 0
        while ovfl and remaining > 0 and guard < 100000:
            guard += 1
            obase = (ovfl - 1) * PAGE_SIZE
            if obase + 4 > len(raw):
                break
            nxt = struct.unpack(">I", raw[obase:obase + 4])[0]
            take = min(remaining, PAGE_SIZE - 4)
            chunk = raw[obase + 4:obase + 4 + take]
            if len(chunk) < take:
                break
            payload.extend(chunk)
            remaining -= take
            ovfl = nxt
        if remaining:
            return None, rowid

    if len(payload) != size:
        return None, rowid
    return bytes(payload), rowid


def decode_record(payload: bytes) -> list:
    header_size, pos = read_varint(payload, 0)
    if header_size > len(payload) or header_size < 1:
        raise ValueError(f"bad header size {header_size}")

    serials = []
    while pos < header_size:
        serial, pos = read_varint(payload, pos)
        serials.append(serial)

    values = []
    body = header_size
    for serial in serials:
        if serial == 0:
            values.append(None)
            continue
        if serial < 12:
            kind = serial
            length = FIXED_WIDTH[serial]
            is_text = False
        else:
            length = (serial - 12) // 2
            is_text = bool(serial & 1)
            kind = 0
        chunk = payload[body:body + length]
        if len(chunk) < length:
            raise ValueError("record body truncated")
        body += length
        if is_text:
            values.append(chunk.decode("utf-8", "replace"))
        elif kind == 7:
            values.append(struct.unpack(">d", chunk)[0])
        elif kind == 8:
            values.append(0)
        elif kind == 9:
            values.append(1)
        elif kind in (1, 2, 3, 4, 5, 6):
            values.append(int.from_bytes(chunk, "big", signed=True))
        else:
            values.append(chunk)
    return values


def walk_table(raw: bytes, root: int) -> list[tuple[int, list]]:
    """Walk a table b-tree and return every (rowid, values) record."""
    rows: list[tuple[int, list]] = []
    visited: set[int] = set()
    stack = [root]
    while stack:
        pgno = stack.pop()
        if pgno in visited or pgno < 1:
            continue
        visited.add(pgno)
        page = page_bytes(raw, pgno)
        if len(page) < PAGE_SIZE:
            continue
        ptype = page[0]
        if ptype == INTERIOR_TABLE:
            # interior table cell: 4-byte left child, then a rowid varint
            for offset in cell_pointers(page):
                if offset + 4 > PAGE_SIZE:
                    continue
                child = struct.unpack(">I", page[offset:offset + 4])[0]
                stack.append(child)
            stack.append(struct.unpack(">I", page[8:12])[0])
        elif ptype == LEAF_TABLE:
            for offset in cell_pointers(page):
                if offset < 8 or offset >= PAGE_SIZE:
                    continue
                payload, rowid = extract_payload(raw, pgno, offset)
                if payload is None:
                    continue
                try:
                    values = decode_record(payload)
                except ValueError:
                    continue
                rows.append((rowid, values))
    return rows


# ---------------------------------------------------------------------------
# schema recovery
# ---------------------------------------------------------------------------

PRINTABLE = set(range(32, 127)) | {9, 10, 13}


def page1_runs(raw: bytes) -> list[str]:
    page1 = raw[:PAGE_SIZE]
    runs: list[str] = []
    start = None
    for i, byte in enumerate(page1):
        if byte in PRINTABLE:
            if start is None:
                start = i
        else:
            if start is not None:
                runs.append(page1[start:i].decode("latin-1"))
            start = None
    if start is not None:
        runs.append(page1[start:].decode("latin-1"))
    return runs


def split_top_level(body: str) -> list[str]:
    parts, depth, current = [], 0, ""
    for ch in body:
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
        if ch == "," and depth == 0:
            parts.append(current.strip())
            current = ""
            continue
        current += ch
    if current.strip():
        parts.append(current.strip())
    return parts


COLUMN_RE = re.compile(r"^([A-Za-z_][A-Za-z0-9_]*)\s+(.+)$", re.DOTALL)


def ddl_columns(ddl: str) -> list[str]:
    inner = ddl[ddl.index("(") + 1:ddl.rindex(")")]
    cols: list[str] = []
    for part in split_top_level(inner):
        flat = " ".join(part.split())
        if re.match(r"^(PRIMARY|UNIQUE|CHECK|FOREIGN|CONSTRAINT)\b", flat, re.IGNORECASE):
            continue
        m = COLUMN_RE.match(flat)
        if m:
            cols.append(m.group(1))
    return cols


def recover_schema_rows(raw: bytes) -> list[tuple[str, str, int, str | None]]:
    """Recover sqlite_schema rows from every leaf-table page in the file."""
    found: list[tuple[str, str, int, str | None]] = []
    npages = len(raw) // PAGE_SIZE
    for pgno in range(1, npages + 1):
        page = page_bytes(raw, pgno)
        if len(page) < PAGE_SIZE or page[0] != LEAF_TABLE:
            continue
        for offset in cell_pointers(page):
            if offset < 8 or offset >= PAGE_SIZE:
                continue
            payload, _rowid = extract_payload(raw, pgno, offset)
            if payload is None:
                continue
            try:
                values = decode_record(payload)
            except ValueError:
                continue
            if len(values) != 5:
                continue
            kind, name, _tbl, rootpage, sql = values
            if kind in ("table", "index") and isinstance(name, str) \
                    and isinstance(rootpage, int):
                found.append((kind, name, rootpage, sql))
    return found


# ---------------------------------------------------------------------------
# column mapping: on-disk order -> model order
# ---------------------------------------------------------------------------

def model_columns() -> dict[str, list[str]]:
    from app.core.database import Base
    import app.models  # noqa: F401
    return {name: [c.name for c in t.columns]
            for name, t in Base.metadata.tables.items()}


def align_columns(on_disk: list[str], model: list[str],
                  row_len: int | None = None) -> list[int] | None:
    """Return, for each model column, the index of the on-disk column.

    ``ALTER TABLE ... ADD COLUMN`` appends a column to the table but does
    not rewrite the CREATE TABLE text kept in sqlite_schema, so the stored
    DDL can list fewer columns than the table actually has.  The extra
    columns are always appended at the end, in the order the migrations
    added them.

    Returns None when the on-disk schema cannot satisfy the model.
    """
    if len(on_disk) == len(model) and set(on_disk) == set(model):
        return [on_disk.index(name) for name in model]

    # The table may physically have more columns than its stored DDL.
    extra = (row_len - len(on_disk)) if row_len is not None else 0
    physical = list(on_disk) + [f"__extra_{i}" for i in range(max(0, extra))]

    mapping: list[int] = []
    for name in model:
        if name in physical:
            mapping.append(physical.index(name))
        else:
            mapping.append(-1)

    # Model columns that do not exist on disk may still have been added by
    # a migration (appended at the end of the physical table).
    missing = [i for i, m in enumerate(mapping) if m < 0]
    if missing:
        tail = [i for i in range(len(mapping)) if mapping[i] >= 0]
        if tail != sorted(tail):
            return None
        # Assign the trailing physical columns to the missing model columns
        # when the counts line up.
        spare = [i for i in range(len(on_disk), len(physical))]
        if len(spare) == len(missing):
            for model_idx, phys_idx in zip(missing, spare):
                mapping[model_idx] = phys_idx
        elif missing:
            return None
    return mapping


def coerce(value, sql_type: str):
    """Coerce a decoded value to what the model column expects."""
    if value is None:
        return None
    upper = sql_type.upper()
    if "INT" in upper:
        try:
            return int(value)
        except (TypeError, ValueError):
            return value
    if "FLOAT" in upper or "REAL" in upper or "DOUBLE" in upper or "NUMERIC" in upper:
        try:
            return float(value)
        except (TypeError, ValueError):
            return value
    if "BOOL" in upper:
        if isinstance(value, (int, float)):
            return int(bool(value))
        return value
    if isinstance(value, bytes):
        return value.decode("utf-8", "replace")
    return value


# ---------------------------------------------------------------------------
# main
# ---------------------------------------------------------------------------

def main() -> int:
    raw = SRC.read_bytes()
    npages = len(raw) // PAGE_SIZE
    print(f"source: {len(raw)} bytes, {npages} pages")

    schema_rows = recover_schema_rows(raw)
    tables: dict[str, tuple[int, str]] = {}
    for kind, name, rootpage, sql in schema_rows:
        if kind == "table" and sql:
            tables[name] = (rootpage, sql)
    print(f"recovered {len(tables)} table definitions with root pages")

    ddl_sql_path = DATA / "recovered_schema.sql"
    ddl_sql_path.write_text(
        "\n\n".join(f"-- root page {root}\n{sql};" for _name, (root, sql)
                    in sorted(tables.items())),
        encoding="utf-8")
    print(f"wrote {ddl_sql_path}")

    models = model_columns()
    model_types = {}
    from app.core.database import Base
    import app.models  # noqa: F401
    for name, table in Base.metadata.tables.items():
        model_types[name] = {c.name: str(c.type) for c in table.columns}

    # ---- walk every table's b-tree -------------------------------------
    recovered: dict[str, list[list]] = defaultdict(list)
    skipped: dict[str, str] = {}
    notes: dict[str, str] = {}
    for name, (root, sql) in sorted(tables.items()):
        rows = walk_table(raw, root)
        on_disk = ddl_columns(sql)
        model = models.get(name)
        if model is None:
            skipped[name] = "no model"
            continue

        # Rows in a table may have different widths when the table was
        # migrated with ALTER TABLE ADD COLUMN: older rows lack the new
        # columns.  Work out the physical layout from the widest row.
        widths = Counter(len(v) for _r, v in rows)
        physical_width = max(widths) if widths else len(on_disk)
        mapping = align_columns(on_disk, model, physical_width)
        if mapping is None:
            skipped[name] = (f"cannot align {on_disk} -> {model} "
                             f"(physical width {physical_width})")
            continue

        out_rows = []
        for _rowid, values in rows:
            # Older rows are missing the appended columns; pad them.
            if len(values) < physical_width:
                values = list(values) + [None] * (physical_width - len(values))
            if len(values) != physical_width:
                continue
            row = []
            for m_idx, d_idx in enumerate(mapping):
                col = model[m_idx]
                if d_idx < 0:
                    row.append(None)
                    continue
                row.append(coerce(values[d_idx], model_types[name][col]))
            out_rows.append(row)
        recovered[name] = out_rows
        notes[name] = f"physical width {physical_width}, widths {dict(widths)}"

    print("\nrows recovered per table:")
    for name in sorted(recovered):
        extra = f"   [{notes[name]}]" if name in notes else ""
        print(f"  {name:28} {len(recovered[name])}{extra}")
    for name, why in sorted(skipped.items()):
        print(f"  {name:28} SKIPPED ({why})")

    # ---- write the recovered database ---------------------------------
    if OUT.exists():
        OUT.unlink()
    from app.core.database import Base
    import app.models  # noqa: F401
    from sqlalchemy import create_engine

    sa_engine = create_engine(f"sqlite:///{OUT}")
    Base.metadata.create_all(sa_engine)
    sa_engine.dispose()

    engine = sqlite3.connect(OUT)
    cur = engine.cursor()
    for name, rows in sorted(recovered.items()):
        if not rows:
            continue
        table = Base.metadata.tables[name]
        cols = [c.name for c in table.columns]
        placeholders = ", ".join("?" for _ in cols)
        sql = (f"INSERT OR REPLACE INTO {name} "
               f"({', '.join(cols)}) VALUES ({placeholders})")
        cur.executemany(sql, rows)
    engine.commit()

    print("\nrecovered database contents:")
    for name in sorted(Base.metadata.tables):
        count = cur.execute(f"SELECT COUNT(*) FROM {name}").fetchone()[0]
        print(f"  {name:28} {count}")
    print("\nintegrity_check:", cur.execute("PRAGMA integrity_check").fetchone()[0])
    print("foreign_key_check:",
          cur.execute("PRAGMA foreign_key_check").fetchall() or "clean")
    engine.close()
    print(f"\nwrote {OUT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
