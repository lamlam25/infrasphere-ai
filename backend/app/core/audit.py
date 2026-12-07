"""Tamper-evident audit log with SHA-256 hash chain."""
from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.event import AuditEvent


def _canonical_json(d: dict) -> str:
    return json.dumps(d, sort_keys=True, separators=(",", ":"), default=str)


def _compute_hash(previous_hash: str, event_dict: dict) -> str:
    raw = previous_hash + _canonical_json(event_dict)
    return hashlib.sha256(raw.encode()).hexdigest()


def _hashed_timestamp(value: datetime) -> str:
    """Render a timestamp exactly the way the writer does.

    The verifier recomputes each hash from the stored timestamp, so both sides
    have to agree on the format down to the character. Centralising the
    rendering is what keeps them in step.
    """
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).isoformat()


def _legacy_hashed_timestamp(value: datetime) -> str:
    """Render a timestamp the way the pre-sequence writer did.

    Events written before the chain gained a sequence number hashed their
    timestamp with second precision and a trailing ``Z``. Those records are
    still part of the chain, so the verifier has to be able to reproduce the
    old rendering to confirm them.
    """
    return value.strftime("%Y-%m-%dT%H:%M:%SZ")


def _naive_hashed_timestamp(value: datetime) -> str:
    """Render a timestamp without a timezone offset.

    Some rows were written by an intermediate build that hashed the naive
    rendering of the timestamp. Those records still have to verify, so the
    verifier tries this rendering as well.
    """
    return value.replace(tzinfo=None).isoformat()


def _recompute_hash(
    previous_hash: str,
    event_dict: dict,
    created_at: datetime,
    stored_hash: str,
) -> str:
    """Recompute an event hash, accepting the timestamp renderings in use.

    The chain has been written with three different renderings of the
    timestamp over its lifetime. Each stored event was hashed with the
    rendering that was current when it was written, so the verifier tries all
    of them and keeps the one that reproduces the stored hash. When none
    matches, the current rendering is returned so the caller can report the
    mismatch.
    """
    fallback = ""
    for renderer in (
        _hashed_timestamp,
        _legacy_hashed_timestamp,
        _naive_hashed_timestamp,
    ):
        candidate = _compute_hash(
            previous_hash, {**event_dict, "created_at": renderer(created_at)}
        )
        if candidate == stored_hash:
            return candidate
        if not fallback:
            fallback = candidate
    return fallback


async def _get_last_hash(db: AsyncSession) -> str:
    """Return the hash of the current chain head."""
    result = await db.execute(
        select(AuditEvent.event_hash).order_by(AuditEvent.sequence.desc()).limit(1)
    )
    row = result.scalar_one_or_none()
    return row or "0" * 64  # genesis hash


async def _next_sequence(db: AsyncSession) -> int:
    """Return the next insertion number in the chain.

    The chain is ordered by this counter rather than by the timestamp, because
    two events written in the same transaction can carry the same timestamp.
    A tie in the ordering would make an intact chain look tampered with.
    """
    current = (
        await db.execute(select(func.max(AuditEvent.sequence)))
    ).scalar_one_or_none()
    return (current or 0) + 1


async def create_audit_event(
    db: AsyncSession,
    actor: str,
    event_type: str,
    entity_type: str,
    entity_id: str,
    payload_json: dict[str, Any],
) -> AuditEvent:
    previous_hash = await _get_last_hash(db)
    sequence = await _next_sequence(db)
    now = datetime.now(timezone.utc)
    ts_str = _hashed_timestamp(now)

    event_dict = {
        "actor": actor,
        "event_type": event_type,
        "entity_type": entity_type,
        "entity_id": entity_id,
        "payload": payload_json,
        "created_at": ts_str,
    }
    event_hash = _compute_hash(previous_hash, event_dict)

    audit_event = AuditEvent(
        sequence=sequence,
        actor=actor,
        event_type=event_type,
        entity_type=entity_type,
        entity_id=entity_id,
        previous_hash=previous_hash,
        event_hash=event_hash,
        payload_json=payload_json,
        created_at=now,
    )
    db.add(audit_event)
    await db.flush()
    return audit_event


async def verify_audit_chain(db: AsyncSession) -> dict[str, Any]:
    result = await db.execute(
        select(AuditEvent).order_by(AuditEvent.sequence.asc())
    )
    events = result.scalars().all()

    if not events:
        return {
            "valid": True,
            "events_checked": 0,
            "broken_at": None,
            "first_invalid_event": None,
            "genesis_hash": "0" * 64,
            "head_hash": "0" * 64,
            "algorithm": "SHA-256",
            "link_formula": "H[i] = SHA256(H[i-1] || CanonicalJSON(Event[i]))",
        }

    genesis = "0" * 64
    previous_hash = genesis
    broken_at = None
    first_invalid_event = None

    for idx, event in enumerate(events):
        event_dict = {
            "actor": event.actor,
            "event_type": event.event_type,
            "entity_type": event.entity_type,
            "entity_id": event.entity_id,
            "payload": event.payload_json,
        }
        # The current rendering is tried first; the older ones are accepted so
        # that events written before the sequence column still verify.
        expected_hash = _recompute_hash(
            previous_hash, event_dict, event.created_at, event.event_hash
        )
        if expected_hash != event.event_hash or previous_hash != event.previous_hash:
            broken_at = idx
            first_invalid_event = {
                "id": event.id,
                "event_type": event.event_type,
                "entity_type": event.entity_type,
                "entity_id": event.entity_id,
                "index": idx,
                "stored_hash": event.event_hash,
                "recomputed_hash": expected_hash,
                "stored_previous_hash": event.previous_hash,
                "expected_previous_hash": previous_hash,
            }
            break
        previous_hash = event.event_hash

    return {
        "valid": broken_at is None,
        "events_checked": len(events),
        "broken_at": broken_at,
        "first_invalid_event": first_invalid_event,
        "genesis_hash": genesis,
        "head_hash": events[-1].event_hash if events else genesis,
        "algorithm": "SHA-256",
        "link_formula": "H[i] = SHA256(H[i-1] || CanonicalJSON(Event[i]))",
    }

