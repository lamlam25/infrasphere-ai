"""Backfill station coordinates for observation rows seeded before the columns existed.

Run once after deploying the latitude/longitude migration.
"""
import asyncio

from sqlalchemy import select

from app.core.database import AsyncSessionLocal, create_tables
from app.models.event import StationObservation

# Coordinates per FFWC gauge, keyed by station_id.
STATION_COORDS = {
    "STN-SUN-01": (25.0658, 91.3950),
    "STN-SYL-01": (24.8949, 91.8687),
    "STN-KUS-01": (24.9667, 92.1500),
    "STN-MEG-01": (24.0500, 90.9800),
    "STN-BRA-01": (25.7000, 89.8200),
    "STN-JAM-01": (24.4530, 89.7080),
    "STN-TEE-01": (26.0300, 88.9300),
    "STN-CTG-01": (22.3000, 91.8000),
    "STN-DHK-01": (23.5800, 90.3400),
    "STN-TUR-01": (23.8000, 90.3600),
}


async def main():
    await create_tables()
    updated = 0
    async with AsyncSessionLocal() as db:
        rows = (await db.execute(select(StationObservation))).scalars().all()
        for row in rows:
            coords = STATION_COORDS.get(row.station_id)
            if coords and row.latitude is None:
                row.latitude, row.longitude = coords
                updated += 1
        if updated:
            await db.commit()
    print(f"Updated {updated} station observation(s) with coordinates")


asyncio.run(main())
