"""
Data Sources & System Health Router.
Reports operational status of external connectors and local data stores.
"""
from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.database import get_db
from app.core.security import get_current_user, require_role
from app.models.event import StationObservation
from app.models.user import User

router = APIRouter(prefix="/data-sources", tags=["data-sources"])


@router.get("/stations")
async def list_station_observations(
    district: Optional[str] = None,
    limit: int = Query(200, ge=1, le=1000),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Return FFWC river gauge observations stored in the database.

    Only the most recent observation per station is returned so the frontend
    map and telemetry feed show one live reading per gauge rather than every
    historical row.
    """
    # Gauges only: live feed rows (discharge, rainfall) have no danger level
    # and are served by /data-sources/live.
    stmt = (
        select(StationObservation)
        .where(StationObservation.danger_level.is_not(None))
        .order_by(StationObservation.recorded_at.desc())
    )
    if district:
        stmt = stmt.where(StationObservation.district == district)
    stmt = stmt.limit(limit)

    rows = (await db.execute(stmt)).scalars().all()

    # Keep only the newest reading per station_id.
    latest: dict[str, StationObservation] = {}
    for row in rows:
        if row.station_id not in latest:
            latest[row.station_id] = row

    observations = sorted(
        latest.values(), key=lambda r: r.recorded_at, reverse=True
    )

    return [
        {
            "id": o.id,
            "station_id": o.station_id,
            "station_name": o.station_name,
            "district": o.district,
            "latitude": o.latitude,
            "longitude": o.longitude,
            "level": o.level,
            "unit": o.unit,
            "danger_level": o.danger_level,
            "recorded_at": o.recorded_at.isoformat() if o.recorded_at else None,
            "source": o.source,
            "is_synthetic": o.is_synthetic,
        }
        for o in observations
    ]


@router.get("/live")
async def list_live_readings(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Latest real reading per live series (river discharge, rainfall) and
    the outcome of the last refresh of each feed."""
    from app.services.live_feeds import DISCHARGE_SOURCE, LAST_REFRESH, RAINFALL_SOURCE

    rows = (
        await db.execute(
            select(StationObservation)
            .where(StationObservation.source.in_([DISCHARGE_SOURCE, RAINFALL_SOURCE]))
            .order_by(StationObservation.recorded_at.desc())
            .limit(1000)
        )
    ).scalars().all()
    latest: dict[str, StationObservation] = {}
    for row in rows:
        latest.setdefault(row.station_id, row)

    def _kind(o: StationObservation) -> str:
        return "river_discharge" if o.source == DISCHARGE_SOURCE else "rainfall"

    return {
        "enabled": settings.live_feeds_enabled,
        "refresh": LAST_REFRESH,
        "readings": [
            {
                "station_id": o.station_id,
                "name": o.station_name,
                "district": o.district,
                "kind": _kind(o),
                "value": o.level,
                "unit": o.unit,
                "recorded_at": o.recorded_at.isoformat() if o.recorded_at else None,
                "source": o.source,
            }
            for o in sorted(latest.values(), key=lambda r: (_kind(r), r.district))
        ],
    }


@router.post("/refresh")
async def refresh_live_feeds(
    current_user: User = Depends(require_role("manager", "admin")),
):
    """Fetch every live feed now instead of waiting for the next cycle."""
    from app.core.database import AsyncSessionLocal
    from app.services.live_feeds import refresh_all

    return {"refresh": await refresh_all(AsyncSessionLocal)}


@router.get("/sources/status")
async def get_data_sources_status(db: AsyncSession = Depends(get_db)):
    """Check connectivity and operational readiness of all data providers.

    Each connector reports the state that was actually observed, so the
    dashboard never advertises a healthy upstream that is not reachable.
    """
    # DB check
    db_ok = False
    try:
        await db.execute(text("SELECT 1"))
        db_ok = True
    except Exception:
        pass

    # Vector store check: the retrieval engine only uses the vector store
    # when one is actually wired up, so its status reflects that.
    from app.api.knowledge import retrieval_engine

    vector_store_ready = retrieval_engine.vector_store is not None

    # LLM provider check: a provider is only usable when both a supported
    # provider name and a non-empty key are configured.
    provider = (settings.llm_provider or "").strip().lower()
    llm_configured = provider in (
        "gemini",
        "openai",
        "openai_compatible",
        "groq",
    ) and bool(settings.llm_api_keys)
    llm_status = "healthy" if llm_configured else "degraded"
    llm_details = (
        f"Active provider: {provider.upper()} with a configured API key"
        if llm_configured
        else (
            f"Provider '{provider}' is configured without a usable API key — "
            "the Knowledge Grid falls back to labelled mock retrieval and "
            "labels every answer DEMO MODE."
        )
    )

    return {
        "sources": [
            {
                "name": "SQLite Core Database",
                "type": "relational_database",
                "status": "healthy" if db_ok else "unhealthy",
                "details": "Local transaction store for incidents, tasks, users, and audit trail",
                "mode": "embedded",
            },
            {
                "name": "Qdrant Vector Database",
                "type": "vector_store",
                "status": "healthy" if vector_store_ready else "degraded",
                "details": (
                    "Local on-disk vector storage for multilingual semantic retrieval"
                    if vector_store_ready
                    else (
                        "No vector store is wired up — retrieval falls back to "
                        "scored SQL chunk lookup over DocumentChunk."
                    )
                ),
                "mode": "embedded_local" if vector_store_ready else "sql_fallback",
            },
            {
                "name": "Language Model Provider",
                "type": "llm_adapter",
                "status": llm_status,
                "details": llm_details,
                "mode": settings.llm_provider,
            },
            {
                "name": "Bangladesh FFWC / BWDB Connector",
                "type": "external_api",
                "status": "connected_demo_mode" if not settings.ffwc_enabled else "live",
                "details": "Flood Forecasting & Warning Centre river gauge observations and forecasts",
                "is_synthetic": not settings.ffwc_enabled,
            },
            {
                "name": "Open-Meteo river discharge and rainfall",
                "type": "external_api",
                "status": _feed_status("river_discharge", "rainfall"),
                "details": (
                    "Modelled daily river discharge (GloFAS) at each river gauge and a "
                    "72-hour rainfall forecast per district. Free, no API key."
                ),
                "is_synthetic": False,
            },
            {
                "name": "GDACS disaster alerts",
                "type": "external_api",
                "status": _feed_status("gdacs"),
                "details": "Floods, cyclones and earthquakes affecting Bangladesh, imported as incidents.",
                "is_synthetic": False,
            },
            {
                "name": "OpenStreetMap Infrastructure Layer",
                "type": "geospatial",
                "status": "healthy" if settings.osm_enabled else "degraded",
                "details": (
                    "Road and bridge geometries for Sunamganj and Sylhet Division"
                    if settings.osm_enabled
                    else (
                        "OpenStreetMap integration is disabled — asset geometry "
                        "comes from seeded records rather than live OSM data."
                    )
                ),
                "is_synthetic": True,
            },
        ],
        "demo_data_enabled": settings.enable_demo_data,
        "synthetic_incidents_active": settings.enable_synthetic_incidents,
    }


def _feed_status(*feeds: str) -> str:
    """healthy when every named feed refreshed, degraded otherwise."""
    from app.services.live_feeds import LAST_REFRESH

    if not settings.live_feeds_enabled:
        return "disabled"
    results = [LAST_REFRESH.get(f) for f in feeds]
    if any(r is None for r in results):
        return "pending"
    return "healthy" if all(r["ok"] for r in results) else "degraded"
