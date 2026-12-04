"""Tests for the /metrics endpoints.

Verifies that /metrics/overview returns counts derived from the database
rather than hardcoded constants, and that the numbers react to data changes.
"""
import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import delete, insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import AsyncSessionLocal, engine
from app.main import app
from app.models.agent import Agent, AgentStatus, AgentType
from app.models.event import AgentRun, AgentRunStatus, StationObservation
from app.models.incident import Incident, IncidentCategory, IncidentSeverity, IncidentStatus

DEMO_EMAIL = "admin@infrasphere.bd"
DEMO_PASSWORD = "Demo1234!"


async def _login(ac: AsyncClient) -> str:
    response = await ac.post(
        "/api/v1/auth/login",
        json={"email": DEMO_EMAIL, "password": DEMO_PASSWORD},
    )
    assert response.status_code == 200, response.text
    return response.json()["access_token"]


@pytest.mark.asyncio
async def test_metrics_overview_requires_authentication():
    """Unauthenticated callers must not be able to read overview metrics."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        response = await ac.get("/api/v1/metrics/overview")
    assert response.status_code == 401


@pytest.mark.asyncio
async def test_metrics_overview_returns_expected_sections():
    """The endpoint returns the full set of dashboard sections."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        token = await _login(ac)
        response = await ac.get(
            "/api/v1/metrics/overview",
            headers={"Authorization": f"Bearer {token}"},
        )
    assert response.status_code == 200, response.text
    data = response.json()

    for section in (
        "incidents",
        "agents",
        "approvals",
        "knowledge",
        "stations",
        "security",
        "audit",
    ):
        assert section in data, f"missing section: {section}"

    assert "generated_at" in data

    # Counts must be integers, never None or negative.
    assert isinstance(data["incidents"]["total"], int)
    assert data["incidents"]["total"] >= 0
    assert isinstance(data["agents"]["total"], int)
    assert isinstance(data["stations"]["total_observations"], int)
    assert isinstance(data["audit"]["total_events"], int)


@pytest.mark.asyncio
async def test_metrics_overview_counts_match_database():
    """Overview counts equal the actual row counts in the database."""
    from sqlalchemy import func, select

    async with AsyncSessionLocal() as db:
        expected_incidents = (
            await db.execute(select(func.count()).select_from(Incident))
        ).scalar_one()
        expected_agents = (
            await db.execute(select(func.count()).select_from(Agent))
        ).scalar_one()
        expected_observations = (
            await db.execute(select(func.count()).select_from(StationObservation))
        ).scalar_one()

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        token = await _login(ac)
        response = await ac.get(
            "/api/v1/metrics/overview",
            headers={"Authorization": f"Bearer {token}"},
        )
    assert response.status_code == 200, response.text
    data = response.json()

    assert data["incidents"]["total"] == expected_incidents
    assert data["agents"]["total"] == expected_agents
    assert data["stations"]["total_observations"] == expected_observations


@pytest.mark.asyncio
async def test_metrics_overview_reacts_to_new_rows():
    """Inserting a row changes the returned counts (no hardcoded fallback)."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        token = await _login(ac)
        headers = {"Authorization": f"Bearer {token}"}

        before = (await ac.get("/api/v1/metrics/overview", headers=headers)).json()
        before_total = before["incidents"]["total"]
        before_critical = before["incidents"]["critical"]

        async with AsyncSessionLocal() as db:
            db.add(
                Incident(
                    id="INC-TEST-OVERVIEW",
                    title="Metrics overview probe incident",
                    description="Inserted by the metrics overview test to prove "
                    "the endpoint counts database rows.",
                    category=IncidentCategory.other,
                    severity=IncidentSeverity.critical,
                    status=IncidentStatus.received,
                    is_synthetic=True,
                )
            )
            await db.commit()

        after = (await ac.get("/api/v1/metrics/overview", headers=headers)).json()
        assert after["incidents"]["total"] == before_total + 1
        assert after["incidents"]["critical"] == before_critical + 1

        # Clean up so the suite stays idempotent.
        async with AsyncSessionLocal() as db:
            await db.execute(
                delete(Incident).where(Incident.id == "INC-TEST-OVERVIEW")
            )
            await db.commit()

        restored = (await ac.get("/api/v1/metrics/overview", headers=headers)).json()
        assert restored["incidents"]["total"] == before_total


@pytest.mark.asyncio
async def test_metrics_summary_requires_authentication():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        response = await ac.get("/api/v1/metrics/summary")
    assert response.status_code == 401
