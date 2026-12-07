"""
Demo governance data: AI recommendations awaiting a human decision, and the
tamper-evident audit chain that records every decision.

The Approvals queue and the Audit trail are empty on a fresh database because
both are written as a side effect of the agent workflow running. That is
correct behaviour, but it leaves a reviewer with nothing to look at.

This module seeds a small, realistic set of decisions so the two pages can
be evaluated without first running a full investigation:

- a few approvals in different states, so the queue shows pending work and
  the history of resolved work
- the matching audit events, written through the same create_audit_event
  helper the application uses, so the hash chain is genuinely linked and
  verifies

The seeded chain is computed with the same function the verifier uses, so a
deployment that seeds this data passes chain verification immediately.
"""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import create_audit_event
from app.models.approval import Approval, ApprovalStatus
from app.models.event import AuditEvent
from app.models.incident import Incident, IncidentStatus
from app.models.user import User

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# Catalog
# ---------------------------------------------------------------------------
# approval_id, incident_id, status, reviewer_role, decision, comment,
# risk_score, risk_level, district
APPROVAL_CATALOG = [
    (
        "APR-DEMO-01",
        "INC-0041",
        ApprovalStatus.pending,
        None,
        None,
        None,
        82,
        "high",
        "Sunamganj",
    ),
    (
        "APR-DEMO-02",
        "INC-0001",
        ApprovalStatus.pending,
        None,
        None,
        None,
        74,
        "high",
        "Sunamganj",
    ),
    (
        "APR-DEMO-03",
        "INC-0010",
        ApprovalStatus.approved,
        "manager",
        "approved",
        "Ground inspection prioritised as per FFWC telemetry. Pump standby ordered for the Kanaighat stretch.",
        88,
        "critical",
        "Sylhet",
    ),
    (
        "APR-DEMO-04",
        "INC-0035",
        ApprovalStatus.needs_revision,
        "manager",
        "needs_revision",
        "Breach length conflicts with the field survey. Re-run triage with the corrected embankment survey before dispatch.",
        91,
        "critical",
        "Kurigram",
    ),
    (
        "APR-DEMO-05",
        "INC-0020",
        ApprovalStatus.rejected,
        "admin",
        "rejected",
        "Tidal water logging is within the seasonal tolerance for this port stretch. No emergency dispatch.",
        35,
        "moderate",
        "Chattogram",
    ),
]


# ---------------------------------------------------------------------------
# Recommendation payload
# ---------------------------------------------------------------------------
def _recommended_actions(risk_level: str, district: str) -> list[dict[str, Any]]:
    """Return the recommended actions for a risk level and district.

    The actions are ordered from the most urgent to the least, so the detail
    view of an approval reads as a plan rather than a list.
    """
    if risk_level == "critical":
        actions = [
            {
                "action": "Deploy emergency response team immediately",
                "priority": "immediate",
                "owner_role": "field_operations",
                "estimated_hours": 1,
                "notes": f"Critical risk recorded in {district}. Mobilise the on-call unit.",
            },
            {
                "action": "Issue public advisory for the affected corridor",
                "priority": "immediate",
                "owner_role": "communications",
                "estimated_hours": 2,
                "notes": "Advise residents to avoid the affected stretch until inspection clears it.",
            },
            {
                "action": "Request FFWC gauge telemetry confirmation",
                "priority": "high",
                "owner_role": "analysis",
                "estimated_hours": 1,
                "notes": "Confirm the water level against the nearest station before dispatch.",
            },
        ]
    elif risk_level == "high":
        actions = [
            {
                "action": "Dispatch a field inspection team",
                "priority": "high",
                "owner_role": "field_operations",
                "estimated_hours": 4,
                "notes": f"Inspect the infrastructure within {district} and report structural findings.",
            },
            {
                "action": "Set up an interim monitoring check",
                "priority": "medium",
                "owner_role": "analysis",
                "estimated_hours": 6,
                "notes": "Re-check the site once the peak flow window has passed.",
            },
        ]
    else:
        actions = [
            {
                "action": "Log the report and schedule routine inspection",
                "priority": "routine",
                "owner_role": "field_operations",
                "estimated_hours": 24,
                "notes": "Risk is within the routine handling band for this district.",
            },
        ]

    return actions


def _recommendation_payload(
    incident: Incident,
    approval_id: str,
    risk_score: int,
    risk_level: str,
    district: str,
) -> dict[str, Any]:
    """Build the recommendation dossier stored with an approval.

    The dossier mirrors what the response agent produces, so the approval
    detail view has the same sections whether the record came from a live
    investigation or from the demo seed.
    """
    actions = _recommended_actions(risk_level, district)

    return {
        "summary": (
            f"{incident.title} in {district} carries a {risk_level} exposure "
            f"(risk score {risk_score}/100). A {len(actions)} step response plan "
            "is proposed for human review."
        ),
        "risk_score": risk_score,
        "risk_level": risk_level,
        "district": district,
        "incident_id": incident.id,
        "incident_title": incident.title,
        "severity": incident.severity.value if hasattr(incident.severity, "value") else str(incident.severity),
        "recommended_actions": actions,
        "evidence": [
            {
                "source": "FFWC river telemetry",
                "detail": (
                    "Gauge readings on the nearest station are consistent with "
                    f"the {risk_level} exposure recorded for this incident."
                ),
            },
            {
                "source": "Asset register",
                "detail": (
                    f"Assets within {district} are mapped against the reported "
                    "location and assessed for the same failure mode."
                ),
            },
            {
                "source": "Triage agent",
                "detail": (
                    "The incident was classified from the reported description "
                    "and cross-checked against the historical log."
                ),
            },
        ],
        "caveats": [
            "Field conditions may differ from the last recorded inspection.",
            "The recommendation is advisory until a reviewer confirms it.",
        ],
        "missing_information": [
            "No post-event site photograph has been attached.",
            "The latest asset condition survey predates this incident.",
        ],
        "limitations": [
            "The risk score uses the recorded observations only; live sensor "
            "readings were not available at the time of the analysis.",
            "The recommendation does not consider the cost of the proposed actions.",
        ],
        "generated_by": "response_agent",
        "approval_id": approval_id,
        "is_synthetic": True,
    }


# ---------------------------------------------------------------------------
# Seeding
# ---------------------------------------------------------------------------
async def _ensure_audit_event(
    db: AsyncSession,
    *,
    actor: str,
    event_type: str,
    entity_type: str,
    entity_id: str,
    payload_json: dict[str, Any],
) -> bool:
    """Write one audit event unless an equivalent one already exists.

    The demo event types are identified by their entity id, so a database that
    already holds them keeps a single copy and the hash chain is not extended
    with duplicates on every restart.
    """
    existing = (
        await db.execute(
            select(AuditEvent.id).where(
                AuditEvent.event_type == event_type,
                AuditEvent.entity_id == entity_id,
            )
        )
    ).scalar_one_or_none()
    if existing:
        return False

    await create_audit_event(
        db=db,
        actor=actor,
        event_type=event_type,
        entity_type=entity_type,
        entity_id=entity_id,
        payload_json=payload_json,
    )
    return True


async def seed_governance_data(db: AsyncSession) -> int:
    """Seed demo approvals and their audit chain.

    Returns the number of approvals created.

    The seed is idempotent per record rather than all-or-nothing. A database
    that already holds some approvals (for example one written by an earlier
    agent investigation) still receives the demo records it is missing, so a
    deployment never ends up with an Approvals queue or an Audit trail that
    has nothing to show.
    """
    users = await db.execute(select(User))
    users_by_role = {
        u.role.value if hasattr(u.role, "value") else u.role: u
        for u in users.scalars().all()
    }

    manager = users_by_role.get("manager")
    admin = users_by_role.get("admin")
    analyst = users_by_role.get("analyst")
    if not manager:
        logger.warning("No manager user found, skipping governance seeding.")
        return 0

    # The chain is written oldest first so the hashes link in order.
    base_time = datetime.now(timezone.utc) - timedelta(days=3)

    created = 0
    for index, (
        approval_id,
        incident_id,
        status,
        reviewer_role,
        decision,
        comment,
        risk_score,
        risk_level,
        district,
    ) in enumerate(APPROVAL_CATALOG):
        existing = (
            await db.execute(select(Approval.id).where(Approval.id == approval_id))
        ).scalar_one_or_none()
        if existing:
            logger.info("Approval %s already present, skipping.", approval_id)
            continue

        incident = (
            await db.execute(select(Incident).where(Incident.id == incident_id))
        ).scalar_one_or_none()
        if not incident:
            logger.warning("Incident %s not found, skipping %s", incident_id, approval_id)
            continue

        payload = _recommendation_payload(
            incident, approval_id, risk_score, risk_level, district
        )

        reviewer = None
        if reviewer_role == "manager":
            reviewer = manager
        elif reviewer_role == "admin":
            reviewer = admin or manager

        reviewed_at = None
        if status != ApprovalStatus.pending:
            reviewed_at = base_time + timedelta(hours=6 * index + 2)

        approval = Approval(
            id=approval_id,
            incident_id=incident_id,
            recommendation_json=payload,
            reviewer_id=reviewer.id if reviewer else None,
            status=status,
            comment=comment,
            version=2 if status != ApprovalStatus.pending else 1,
            created_at=base_time + timedelta(hours=6 * index),
            reviewed_at=reviewed_at,
        )
        db.add(approval)
        await db.flush()

        # Reflect the decision on the incident, the same way the approval
        # service does when a manager decides.
        incident.status = {
            ApprovalStatus.approved: IncidentStatus.approved,
            ApprovalStatus.rejected: IncidentStatus.rejected,
            ApprovalStatus.needs_revision: IncidentStatus.analyzing,
            ApprovalStatus.pending: IncidentStatus.pending_approval,
        }[status]

        created += 1

        # The audit event for a decision. The genesis hash is all zeros and
        # every later event links to the previous one.
        if status == ApprovalStatus.pending:
            await create_audit_event(
                db=db,
                actor=(analyst.id if analyst else manager.id),
                event_type="recommendation_submitted",
                entity_type="approval",
                entity_id=approval_id,
                payload_json={
                    "approval_id": approval_id,
                    "incident_id": incident_id,
                    "decision": "pending",
                    "comment": "Recommendation produced by the response agent and queued for human review.",
                    "reviewer_role": "analyst",
                    "timestamp": (base_time + timedelta(hours=6 * index)).isoformat(),
                },
            )
        else:
            await create_audit_event(
                db=db,
                actor=reviewer.id if reviewer else manager.id,
                event_type="human_approval_decision",
                entity_type="approval",
                entity_id=approval_id,
                payload_json={
                    "approval_id": approval_id,
                    "incident_id": incident_id,
                    "decision": decision,
                    "comment": comment or "",
                    "reviewer_role": reviewer_role,
                    "timestamp": reviewed_at.isoformat() if reviewed_at else None,
                },
            )

    # The two remaining event types the Audit page describes. They are only
    # written when they are missing, so re-running the seed does not duplicate
    # them or break the chain.
    await _ensure_audit_event(
        db=db,
        actor=analyst.id if analyst else manager.id,
        event_type="secureai_inspection",
        entity_type="security_event",
        entity_id="SEC-DEMO-01",
        payload_json={
            "decision": "allow",
            "threat_type": "none",
            "risk_level": "low",
            "confidence": 0.98,
            "detection_method": "heuristic",
            "input_hash": "0" * 64,
            "note": "Routine inspection of an operator prompt.",
        },
    )

    await _ensure_audit_event(
        db=db,
        actor=manager.id,
        event_type="circuit_breaker_tripped",
        entity_type="agent",
        entity_id="triage",
        payload_json={
            "state": "open",
            "reason": "Repeated calls to the same tool exceeded the configured limit.",
            "trip_count": 1,
        },
    )

    await db.commit()
    logger.info("Seeded %d demo approvals with a linked audit chain.", created)
    return created
