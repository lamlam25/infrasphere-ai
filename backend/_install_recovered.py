"""Install the recovered database as the live database.

Steps
-----
1. Back up the corrupted file.
2. Apply the district backfill (teams.district is NULL in the damaged
   source; the live schema derives district from district-or-zone).
3. Copy the recovered database over the live path.
4. Re-run the application's additive SQLite upgrades so the live schema
   matches the models exactly.
"""
from __future__ import annotations

import shutil
import sqlite3
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parent
sys.path.insert(0, str(BACKEND))

DATA = BACKEND / "data"
LIVE = DATA / "infrasphere.db"
RECOVERED = DATA / "recovered.db"
BACKUP = DATA / "infrasphere.corrupt.bak"


def main() -> int:
    if not RECOVERED.exists():
        print("recovered.db missing - run _salvage_db.py first")
        return 1

    if LIVE.exists() and not BACKUP.exists():
        shutil.copy2(LIVE, BACKUP)
        print(f"backed up corrupted database -> {BACKUP.name}")

    # Backfill teams.district from teams.zone where district is NULL.
    con = sqlite3.connect(RECOVERED)
    con.execute("UPDATE teams SET district = zone WHERE district IS NULL")
    con.commit()
    updated = con.execute(
        "SELECT COUNT(*) FROM teams WHERE district IS NOT NULL").fetchone()[0]
    con.close()
    print(f"teams with district: {updated}")

    shutil.copy2(RECOVERED, LIVE)
    print(f"installed {LIVE.name} ({LIVE.stat().st_size} bytes)")

    con = sqlite3.connect(LIVE)
    print("integrity_check:", con.execute("PRAGMA integrity_check").fetchone()[0])
    con.close()

    # Run the application's own additive upgrades against the new file.
    import asyncio
    from app.core.database import create_tables
    asyncio.run(create_tables())
    print("applied additive SQLite upgrades")

    con = sqlite3.connect(LIVE)
    print("\nfinal table counts:")
    for (name,) in con.execute(
            "SELECT name FROM sqlite_master WHERE type='table' "
            "AND name NOT LIKE 'sqlite_%' ORDER BY name"):
        count = con.execute(f"SELECT COUNT(*) FROM {name}").fetchone()[0]
        print(f"  {name:28} {count}")
    print("\nintegrity_check:", con.execute("PRAGMA integrity_check").fetchone()[0])
    con.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
