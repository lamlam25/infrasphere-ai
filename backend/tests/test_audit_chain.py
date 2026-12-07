"""
Tests for the audit trail: the hash chain itself, the event sources that
feed it, and the demo governance data that gives a reviewer something to
look at on a fresh database.
"""
from __future__ import annotations

import json

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from app.core.audit import _canonical_json, _compute_hash
from app.main import app
from app.models.event import AuditEvent


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


async def _login(client: AsyncClient) -> str:
    res = await client.post(
        "/api/v1/auth/login",
        json={"email": "manager@infrasphere.bd", "password": "Demo1234!"},
    )
    assert res.status_code == 200, res.text
    return res.json()["access_token"]


# ---------------------------------------------------------------------------
# Chain mechanics
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_event_hash_covers_the_previous_hash():
    """A hash must depend on the previous hash, not only on its own content.

    Without the previous hash in the input, an attacker could replace an
    event and recompute that event's hash without breaking the chain.
    """
    genesis = "0" * 64
    event = {
        "actor": "someone",
        "event_type": "human_approval_decision",
        "entity_type": "approval",
        "entity_id": "APR-1",
        "payload": {"decision": "approved"},
        "created_at": "2026-01-01T00:00:00+00:00",
    }
    other = {**event, "entity_id": "APR-2"}

    first = _compute_hash(genesis, event)
    second = _compute_hash(first, event)

    assert first != second, (
        "the same event at a different position must hash differently"
    )
    assert _compute_hash(genesis, other) != first


@pytest.mark.asyncio
async def test_canonical_json_is_order_independent():
    """The canonical form must not depend on key order."""
    a = {"b": 2, "a": 1, "c": [3, 1]}
    b = {"c": [3, 1], "a": 1, "b": 2}
    assert _canonical_json(a) == _canonical_json(b)
    assert json.loads(_canonical_json(a)) == json.loads(_canonical_json(b))


@pytest.mark.asyncio
async def test_tampering_with_an_event_breaks_the_chain():
    """Recomputing an altered event cannot produce the stored hash."""
    genesis = "0" * 64
    event = {
        "actor": "someone",
        "event_type": "human_approval_decision",
        "entity_type": "approval",
        "entity_id": "APR-1",
        "payload": {"decision": "approved"},
        "created_at": "2026-01-01T00:00:00+00:00",
    }
    tampered = {**event, "payload": {"decision": "rejected"}}

    stored = _compute_hash(genesis, event)
    recomputed = _compute_hash(genesis, tampered)
    assert stored != recomputed


# ---------------------------------------------------------------------------
# Event sources
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_secureai_inspection_writes_an_audit_event():
    """Inspecting a prompt must leave a trace in the audit trail.

    The Audit page tells the reviewer that events are written when someone
    inspects a prompt in SecureAI. That has to be true, otherwise the page
    is describing behaviour the backend does not have.
    """
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        token = await _login(ac)
        headers = _auth(token)

        before = await ac.get("/api/v1/audit/events", headers=headers)
        before_count = len(before.json())

        res = await ac.post(
            "/api/v1/secureai/inspect",
            json={"text": "Summarise the Sunamganj gauge reading for the operator brief."},
            headers=headers,
        )
        assert res.status_code == 200, res.text

        after = await ac.get("/api/v1/audit/events", headers=headers)
        events = after.json()
        assert len(events) == before_count + 1, "the inspection must append an audit event"

        newest = events[0]
        assert newest["event_type"] == "secureai_inspection"
        assert newest["entity_type"] == "security_event"
        # The inspection endpoint reports the decision under "decision".
        assert newest["payload"]["decision"] == res.json()["decision"]
        assert newest["payload"]["threat_type"] == res.json()["threat_type"]


@pytest.mark.asyncio
async def test_circuit_breaker_trip_and_reset_write_audit_events():
    """Opening and closing a breaker must both be traceable."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        token = await _login(ac)
        headers = _auth(token)

        before = await ac.get("/api/v1/audit/events", headers=headers)
        before_count = len(before.json())

        trip = await ac.post(
            "/api/v1/agentops/circuit-breakers/security_guardian/trip",
            json={"reason": "Repeated tool calls exceeded the configured limit."},
            headers=headers,
        )
        assert trip.status_code == 200, trip.text

        reset = await ac.post(
            "/api/v1/agentops/circuit-breakers/security_guardian/reset",
            headers=headers,
        )
        assert reset.status_code == 200, reset.text

        after = await ac.get("/api/v1/audit/events", headers=headers)
        events = after.json()
        assert len(events) == before_count + 2

        types = [e["event_type"] for e in events[:2]]
        assert "circuit_breaker_tripped" in types
        assert "circuit_breaker_reset" in types


# ---------------------------------------------------------------------------
# Verification endpoint
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_verify_reports_the_chain_anchors():
    """The verification result must expose the anchors it checked against.

    Without the genesis and head hash a reviewer cannot tell what was
    verified, so the endpoint has to describe the chain it walked.
    """
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        token = await _login(ac)
        res = await ac.get("/api/v1/audit/verify", headers=_auth(token))
        assert res.status_code == 200, res.text
        data = res.json()

        assert data["verified"] is True, data.get("message")
        assert data["algorithm"] == "SHA-256"
        assert data["events_checked"] > 0
        assert data["genesis_hash"] == "0" * 64
        assert data["head_hash"]
        assert "SHA256" in data["link_formula"]


@pytest.mark.asyncio
async def test_verify_detects_a_tampered_event():
    """Altering a stored event must make verification fail.

    The value of the chain is that it detects edits, so the detector has to
    actually fire when an event is changed.
    """
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        token = await _login(ac)
        headers = _auth(token)

        # Write an event through the application so the test exercises the
        # same write path the application uses.
        res = await ac.post(
            "/api/v1/secureai/inspect",
            json={"text": "Produce the daily operational brief for the control room."},
            headers=headers,
        )
        assert res.status_code == 200, res.text

        from app.core.database import AsyncSessionLocal

        async with AsyncSessionLocal() as db:
            target = (
                await db.execute(
                    select(AuditEvent).order_by(AuditEvent.sequence.desc()).limit(1)
                )
            ).scalar_one()
            target_id = target.id
            original_payload = target.payload_json
            target.payload_json = {
                **(original_payload or {}),
                "decision": "allow",
                "tampered": True,
            }
            await db.commit()

        try:
            verify = await ac.get("/api/v1/audit/verify", headers=headers)
            data = verify.json()
            assert data["verified"] is False, "a tampered event must fail verification"
            assert data["tampering_detected"] is True
            assert data["first_invalid_event"] is not None
            # The report must identify the offending event, not merely say that
            # something is wrong, so a reviewer can look the record up.
            invalid = data["first_invalid_event"]
            assert invalid["id"] == target_id
            assert invalid["event_type"] == "secureai_inspection"
            assert invalid["stored_hash"] != invalid["recomputed_hash"]
        finally:
            async with AsyncSessionLocal() as db:
                target = (
                    await db.execute(select(AuditEvent).where(AuditEvent.id == target_id))
                ).scalar_one()
                target.payload_json = original_payload
                await db.commit()


# ---------------------------------------------------------------------------
# Demo governance data
# ---------------------------------------------------------------------------
@pytest.mark.asyncio
async def test_demo_approvals_are_seeded_and_reviewable():
    """A fresh database must present a populated approvals queue."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        token = await _login(ac)
        res = await ac.get("/api/v1/approvals", headers=_auth(token))
        assert res.status_code == 200, res.text
        approvals = res.json()

        assert len(approvals) >= 5, "the demo seed must create approvals"

        statuses = {a["status"] for a in approvals}
        assert "pending" in statuses, "the queue must show work waiting for a decision"

        for approval in approvals:
            assert approval["recommendation"], "each approval must carry a recommendation"
            assert approval["recommendation"].get("summary")
            assert approval["recommendation"].get("evidence")


@pytest.mark.asyncio
async def test_demo_audit_chain_is_linked_and_verifies():
    """The seeded audit events must form a real, verifiable chain."""
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        token = await _login(ac)
        headers = _auth(token)

        res = await ac.get("/api/v1/audit/events", headers=headers)
        assert res.status_code == 200, res.text
        events = res.json()
        assert events, "the demo data must seed audit events"

        # The listing is newest first; the chain is oldest first.
        ordered = list(reversed(events))
        assert ordered[0]["previous_hash"] == "0" * 64, "the first event links to the genesis"
        for previous, current in zip(ordered, ordered[1:]):
            assert current["previous_hash"] == previous["event_hash"], (
                "every event must link to the hash of the event before it"
            )

        verify = await ac.get("/api/v1/audit/verify", headers=headers)
        data = verify.json()
        assert data["verified"] is True, data.get("message")
        assert data["events_checked"] == len(events)
        assert data["head_hash"] == ordered[-1]["event_hash"]


@pytest.mark.asyncio
async def test_seeded_audit_covers_every_event_type_the_ui_describes():
    """The Audit page names three event sources. All three must be present.

    The page tells the reviewer that events are written when someone
    inspects a prompt in SecureAI, records a decision in Approvals, or
    changes a circuit breaker. If a source is missing the page is
    describing behaviour that does not happen.
    """
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        token = await _login(ac)
        res = await ac.get("/api/v1/audit/events?limit=200", headers=_auth(token))
        assert res.status_code == 200, res.text
        types = {e["event_type"] for e in res.json()}

        assert "human_approval_decision" in types
        assert "secureai_inspection" in types
        assert "circuit_breaker_tripped" in types
        assert "recommendation_submitted" in types
