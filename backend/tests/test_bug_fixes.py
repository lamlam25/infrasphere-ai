"""Regression tests for bugs found in the December 2026 review."""
import uuid

import pytest
from httpx import ASGITransport, AsyncClient

from app.main import app

API = "/api/v1"


async def _login(ac: AsyncClient, email: str, password: str = "Demo1234!") -> dict:
    res = await ac.post(f"{API}/auth/login", json={"email": email, "password": password})
    assert res.status_code == 200, res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def _client() -> AsyncClient:
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://test")


INCIDENT = {
    "title": "Regression intake",
    "description": "Water rising near the bridge approach road",
    "district": "Sylhet",
    "category": "flooding",
    "severity": "high",
    "latitude": 24.89,
    "longitude": 91.86,
    "language": "en",
    "source": "manual_intake",
    "is_synthetic": True,
}


@pytest.mark.asyncio
async def test_new_incidents_do_not_collide_with_seeded_ids():
    async with _client() as ac:
        h = await _login(ac, "manager@infrasphere.bd")
        ids = set()
        for _ in range(2):
            res = await ac.post(f"{API}/incidents", json=INCIDENT, headers=h)
            assert res.status_code == 201, res.text
            ids.add(res.json()["id"])
        assert len(ids) == 2


@pytest.mark.asyncio
async def test_asset_ids_stay_unique_after_a_delete():
    async with _client() as ac:
        h = await _login(ac, "manager@infrasphere.bd")
        assets = await ac.get(f"{API}/assets?limit=500", headers=h)
        template = {
            k: v
            for k, v in assets.json()[0].items()
            if k not in ("id", "created_at", "updated_at")
        }
        first = await ac.post(f"{API}/assets", json=template, headers=h)
        second = await ac.post(f"{API}/assets", json=template, headers=h)
        assert first.status_code == second.status_code == 201, (first.text, second.text)
        assert (await ac.delete(f"{API}/assets/{first.json()['id']}", headers=h)).status_code == 204
        third = await ac.post(f"{API}/assets", json=template, headers=h)
        assert third.status_code == 201, third.text
        assert third.json()["id"] != second.json()["id"]


@pytest.mark.asyncio
async def test_analyze_keeps_working_on_repeated_runs():
    async with _client() as ac:
        h = await _login(ac, "manager@infrasphere.bd")
        for _ in range(5):
            res = await ac.post(f"{API}/incidents/INC-0002/analyze", headers=h)
            assert res.status_code == 200, res.text
            body = res.json()
            assert body["status"] == "waiting_approval", body.get("error")
            assert body["error"] is None


@pytest.mark.asyncio
async def test_analyzed_incident_can_be_deleted_by_a_manager_only():
    async with _client() as ac:
        manager = await _login(ac, "manager@infrasphere.bd")
        analyst = await _login(ac, "analyst@infrasphere.bd")
        created = await ac.post(f"{API}/incidents", json=INCIDENT, headers=manager)
        incident_id = created.json()["id"]
        assert (await ac.post(f"{API}/incidents/{incident_id}/analyze", headers=manager)).status_code == 200

        assert (await ac.delete(f"{API}/incidents/{incident_id}", headers=analyst)).status_code == 403
        assert (await ac.delete(f"{API}/incidents/{incident_id}", headers=manager)).status_code == 204
        assert (await ac.get(f"{API}/incidents/{incident_id}", headers=manager)).status_code == 404


@pytest.mark.asyncio
async def test_registration_cannot_grant_admin_and_role_is_not_self_editable():
    email = f"Reg-{uuid.uuid4().hex[:8]}@Example.com"
    async with _client() as ac:
        res = await ac.post(
            f"{API}/auth/register",
            json={"email": email, "password": "secret123", "full_name": "Test", "role": "admin"},
        )
        assert res.status_code == 200, res.text
        user = res.json()["user"]
        assert user["role"] == "analyst"

        # Login works with the email as typed, whatever its case.
        h = await _login(ac, email, "secret123")

        promote = await ac.patch(f"{API}/users/{user['id']}", json={"role": "admin"}, headers=h)
        assert promote.status_code == 403
        rename = await ac.patch(f"{API}/users/{user['id']}", json={"full_name": "Renamed"}, headers=h)
        assert rename.status_code == 200
