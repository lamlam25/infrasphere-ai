"""Live Bangladesh data feeds.

Pulls real observations from public sources that need no API key and stores
them next to the seeded data, marked ``is_synthetic=False``:

* Open-Meteo Flood API (GloFAS model): daily river discharge at each seeded
  river gauge. Stored as station ``<gauge id>-Q`` in m3/s. This is a modelled
  discharge, not a measured water level, so it has no danger level.
* Open-Meteo Forecast API: rainfall forecast for the next 72 hours for each
  district that has a gauge. Stored as station ``RAIN-<DISTRICT>`` in mm. The
  Risk agent reads it as its precipitation indicator.
* GDACS: disaster alerts (floods, cyclones, earthquakes) affecting Bangladesh,
  stored as incidents with ``source="gdacs:<event id>"`` so each is stored once.

The official FFWC/BWDB API needs an account; once one is granted it can be
added here as one more fetcher (see ``settings.ffwc_*``).

A failed fetch is logged and recorded in ``LAST_REFRESH``; the readings
already stored are kept and the app keeps running.
"""
from __future__ import annotations

import asyncio
import logging
import math
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.ids import next_prefixed_id
from app.models.event import StationObservation
from app.models.incident import Incident, IncidentCategory, IncidentSeverity, IncidentStatus

logger = logging.getLogger(__name__)

FLOOD_URL = "https://flood-api.open-meteo.com/v1/flood"
FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
GDACS_URL = "https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH"

DISCHARGE_SOURCE = "open-meteo-glofas"
RAINFALL_SOURCE = "open-meteo-forecast"
GDACS_SOURCE_PREFIX = "gdacs:"

TIMEOUT = httpx.Timeout(20.0)
GDACS_TIMEOUT = httpx.Timeout(120.0)  # GDACS often takes 20-90 s to answer
NEIGHBOURHOOD = (-0.05, 0.0, 0.05)  # degrees, about 5 km

# Result of the most recent refresh per feed, shown on the status endpoint.
LAST_REFRESH: dict[str, dict[str, Any]] = {}


# ---------------------------------------------------------------------------
# Reference points: the seeded river gauges (they carry a danger level).
# ---------------------------------------------------------------------------

async def _gauges(db: AsyncSession) -> list[StationObservation]:
    rows = (
        await db.execute(
            select(StationObservation)
            .where(StationObservation.danger_level.is_not(None))
            .where(StationObservation.latitude.is_not(None))
            .order_by(StationObservation.recorded_at.desc())
        )
    ).scalars().all()
    latest: dict[str, StationObservation] = {}
    for row in rows:
        latest.setdefault(row.station_id, row)
    return list(latest.values())


def _as_list(payload: Any) -> list[dict]:
    """Open-Meteo returns an object for one location and a list for several."""
    if isinstance(payload, list):
        return payload
    return [payload] if isinstance(payload, dict) else []


# ---------------------------------------------------------------------------
# Parsers (pure, unit-tested against saved responses)
# ---------------------------------------------------------------------------

def parse_discharge(payload: Any) -> list[dict | None]:
    """Per location: today's discharge and a trend from the 3-day forecast."""
    out: list[dict | None] = []
    for loc in _as_list(payload):
        values = [v for v in (loc.get("daily") or {}).get("river_discharge") or [] if v is not None]
        if not values:
            out.append(None)
            continue
        today, last = float(values[0]), float(values[-1])
        change = (last - today) / today if today else 0.0
        trend = "rising" if change > 0.05 else "falling" if change < -0.05 else "steady"
        out.append({"discharge": round(today, 2), "trend": trend})
    return out


def parse_rainfall(payload: Any) -> list[float | None]:
    """Per location: total forecast rainfall in mm over the returned days."""
    out: list[float | None] = []
    for loc in _as_list(payload):
        values = [v for v in (loc.get("daily") or {}).get("precipitation_sum") or [] if v is not None]
        out.append(round(float(sum(values)), 1) if values else None)
    return out


_GDACS_TYPES = {"FL": "Flood", "TC": "Tropical cyclone", "EQ": "Earthquake", "DR": "Drought"}
_GDACS_SEVERITY = {
    "red": IncidentSeverity.critical,
    "orange": IncidentSeverity.high,
    "green": IncidentSeverity.medium,
}


def parse_gdacs(payload: Any) -> list[dict]:
    events = []
    for feature in (payload or {}).get("features") or []:
        p = feature.get("properties") or {}
        coords = (feature.get("geometry") or {}).get("coordinates") or [None, None]
        if p.get("eventtype") not in _GDACS_TYPES or p.get("eventid") is None:
            continue
        events.append(
            {
                "event_id": f"{p['eventtype']}{p['eventid']}",
                "type": p["eventtype"],
                "name": p.get("name") or _GDACS_TYPES[p["eventtype"]],
                "description": p.get("htmldescription") or p.get("description") or "",
                "severity_text": (p.get("severitydata") or {}).get("severitytext") or "",
                "alert": str(p.get("alertlevel") or "").lower(),
                "from_date": p.get("fromdate"),
                "longitude": coords[0],
                "latitude": coords[1],
            }
        )
    return events


# ---------------------------------------------------------------------------
# Fetchers
# ---------------------------------------------------------------------------

async def refresh_discharge(db: AsyncSession, client: httpx.AsyncClient) -> int:
    gauges = await _gauges(db)
    if not gauges:
        return 0
    # The GloFAS grid is about 5 km, so the cell at a gauge's exact position
    # often misses the main channel (the Meghna at Bhairab read 1 m3/s). Each
    # gauge is sampled on a 3x3 neighbourhood and the largest discharge,
    # which is the main river, is kept.
    lats, lons = [], []
    for g in gauges:
        for dlat in NEIGHBOURHOOD:
            for dlon in NEIGHBOURHOOD:
                lats.append(f"{g.latitude + dlat:.4f}")
                lons.append(f"{g.longitude + dlon:.4f}")
    res = await client.get(
        FLOOD_URL,
        params={
            "latitude": ",".join(lats),
            "longitude": ",".join(lons),
            "daily": "river_discharge",
            "forecast_days": 3,
        },
    )
    res.raise_for_status()
    cells = parse_discharge(res.json())
    per_gauge = len(NEIGHBOURHOOD) ** 2
    now = datetime.now(timezone.utc)
    stored = 0
    for i, gauge in enumerate(gauges):
        candidates = [c for c in cells[i * per_gauge:(i + 1) * per_gauge] if c is not None]
        if not candidates:
            continue
        reading = max(candidates, key=lambda c: c["discharge"])
        db.add(
            StationObservation(
                station_id=f"{gauge.station_id}-Q",
                station_name=f"{gauge.station_name.split(' - ')[0]} near {gauge.district} (modelled discharge, {reading['trend']})",
                district=gauge.district,
                latitude=gauge.latitude,
                longitude=gauge.longitude,
                level=reading["discharge"],
                unit="m3/s",
                danger_level=None,
                recorded_at=now,
                source=DISCHARGE_SOURCE,
                is_synthetic=False,
            )
        )
        stored += 1
    return stored


async def refresh_rainfall(db: AsyncSession, client: httpx.AsyncClient) -> int:
    districts: dict[str, StationObservation] = {}
    for gauge in await _gauges(db):
        districts.setdefault(gauge.district, gauge)
    if not districts:
        return 0
    points = list(districts.values())
    res = await client.get(
        FORECAST_URL,
        params={
            "latitude": ",".join(f"{p.latitude:.4f}" for p in points),
            "longitude": ",".join(f"{p.longitude:.4f}" for p in points),
            "daily": "precipitation_sum",
            "forecast_days": 3,
            "timezone": "Asia/Dhaka",
        },
    )
    res.raise_for_status()
    now = datetime.now(timezone.utc)
    stored = 0
    for point, total in zip(points, parse_rainfall(res.json())):
        if total is None:
            continue
        db.add(
            StationObservation(
                station_id=f"RAIN-{point.district.upper()}",
                station_name=f"{point.district} rainfall forecast, next 72 h",
                district=point.district,
                latitude=point.latitude,
                longitude=point.longitude,
                level=total,
                unit="mm",
                danger_level=None,
                recorded_at=now,
                source=RAINFALL_SOURCE,
                is_synthetic=False,
            )
        )
        stored += 1
    return stored


def _nearest_district(lat: float | None, lon: float | None, gauges: list[StationObservation]) -> str:
    if lat is None or lon is None or not gauges:
        return "Bangladesh"
    best = min(gauges, key=lambda g: math.hypot(g.latitude - lat, g.longitude - lon))
    # Only borrow a gauge's district when the event is close to it (about
    # 55 km); otherwise a coastal event would be filed under a far district.
    if math.hypot(best.latitude - lat, best.longitude - lon) > 0.5:
        return "Bangladesh"
    return best.district


async def refresh_gdacs(db: AsyncSession, client: httpx.AsyncClient) -> int:
    today = datetime.now(timezone.utc).date()
    params = {
        "country": "Bangladesh",
        "fromdate": (today - timedelta(days=365)).isoformat(),
        "todate": today.isoformat(),
    }
    try:
        res = await client.get(GDACS_URL, params=params, timeout=GDACS_TIMEOUT)
    except httpx.TimeoutException:
        # One slow answer should not cost a whole refresh cycle.
        res = await client.get(GDACS_URL, params=params, timeout=GDACS_TIMEOUT)
    if res.status_code == 204 or not res.content:
        return 0  # GDACS answers with no body when there are no events
    res.raise_for_status()
    events = parse_gdacs(res.json())
    if not events:
        return 0

    known = set(
        (
            await db.execute(
                select(Incident.source).where(Incident.source.like(f"{GDACS_SOURCE_PREFIX}%"))
            )
        ).scalars().all()
    )
    gauges = await _gauges(db)
    stored = 0
    for ev in events:
        source = f"{GDACS_SOURCE_PREFIX}{ev['event_id']}"
        if source in known:
            continue
        detail = f" {ev['severity_text']}." if ev["severity_text"] else ""
        db.add(
            Incident(
                id=await next_prefixed_id(db, Incident.id, "INC"),
                title=f"GDACS alert: {ev['name']}"[:512],
                description=f"{ev['description']}{detail} Imported from the GDACS global disaster alert feed.",
                category=IncidentCategory.flooding if ev["type"] in ("FL", "TC") else IncidentCategory.other,
                severity=_GDACS_SEVERITY.get(ev["alert"], IncidentSeverity.medium),
                status=IncidentStatus.received,
                latitude=ev["latitude"],
                longitude=ev["longitude"],
                district=_nearest_district(ev["latitude"], ev["longitude"], gauges),
                language="en",
                source=source,
                is_synthetic=False,
            )
        )
        await db.flush()  # so the next ID sees this one
        known.add(source)
        stored += 1
    return stored


FEEDS = {
    "river_discharge": refresh_discharge,
    "rainfall": refresh_rainfall,
    "gdacs": refresh_gdacs,
}


async def refresh_all(session_factory) -> dict[str, dict[str, Any]]:
    """Run every feed in its own transaction; one failure does not stop the rest."""
    async with httpx.AsyncClient(timeout=TIMEOUT, headers={"User-Agent": "InfraSphere-AI"}) as client:
        for name, fetch in FEEDS.items():
            started = datetime.now(timezone.utc)
            async with session_factory() as db:
                try:
                    count = await fetch(db, client)
                    await db.commit()
                    LAST_REFRESH[name] = {"ok": True, "stored": count, "at": started.isoformat(), "error": None}
                    logger.info("Live feed %s: stored %d rows", name, count)
                except Exception as exc:  # noqa: BLE001 - keep the other feeds running
                    await db.rollback()
                    LAST_REFRESH[name] = {
                        "ok": False,
                        "stored": 0,
                        "at": started.isoformat(),
                        "error": f"{type(exc).__name__}: {exc}"[:300],
                    }
                    logger.warning("Live feed %s failed: %s", name, exc)
    return dict(LAST_REFRESH)


async def run_periodically(session_factory) -> None:
    """Background loop started from the app lifespan."""
    interval = max(15, settings.live_feeds_interval_minutes) * 60
    while True:
        try:
            await refresh_all(session_factory)
        except Exception:  # noqa: BLE001
            logger.exception("Live feed refresh crashed")
        await asyncio.sleep(interval)
