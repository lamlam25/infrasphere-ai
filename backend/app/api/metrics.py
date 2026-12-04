"""Metrics router: summary and overview statistics."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import get_current_user
from app.models.agent import Agent, AgentStatus
from app.models.approval import Approval, ApprovalStatus
from app.models.document import Document, DocumentChunk, DocumentStatus
from app.models.event import (
    AgentRun,
    AgentRunStatus,
    AuditEvent,
    SecurityEvent,
    StationObservation,
)
from app.models.incident import Incident, IncidentSeverity, IncidentStatus
from app.models.user import User

router = APIRouter(prefix="/metrics", tags=["metrics"])


@router.get("/summary")
async def metrics_summary(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    # Incidents by status
    inc_result = await db.execute(
        select(Incident.status, func.count().label("count"))
        .group_by(Incident.status)
    )
    incidents_by_status = {row.status.value: row.count for row in inc_result}

    # Total incidents
    total_result = await db.execute(select(func.count()).select_from(Incident))
    total_incidents = total_result.scalar_one()

    # Active agents
    agents_result = await db.execute(
        select(func.count()).select_from(Agent).where(Agent.status == AgentStatus.active)
    )
    active_agents = agents_result.scalar_one()

    # Pending approvals
    approvals_result = await db.execute(
        select(func.count()).select_from(Approval).where(
            Approval.status == ApprovalStatus.pending
        )
    )
    pending_approvals = approvals_result.scalar_one()

    # Recent security events (last 24h)
    since = datetime.now(timezone.utc) - timedelta(hours=24)
    sec_result = await db.execute(
        select(func.count()).select_from(SecurityEvent).where(
            SecurityEvent.timestamp >= since
        )
    )
    recent_security_events = sec_result.scalar_one()

    return {
        "total_incidents": total_incidents,
        "incidents_by_status": incidents_by_status,
        "active_agents": active_agents,
        "pending_approvals": pending_approvals,
        "recent_security_events_24h": recent_security_events,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


@router.get("/overview")
async def metrics_overview(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Database-backed overview counters for the frontend dashboard.

    Every value is a real aggregate query against the database. There are no
    hardcoded fallback numbers: an empty table yields 0, and a query failure
    surfaces as an HTTP error rather than a plausible-looking constant.
    """
    now = datetime.now(timezone.utc)
    since_24h = now - timedelta(hours=24)
    since_7d = now - timedelta(days=7)

    # --- Incidents -------------------------------------------------------
    total_incidents = (
        await db.execute(select(func.count()).select_from(Incident))
    ).scalar_one()

    open_incidents = (
        await db.execute(
            select(func.count())
            .select_from(Incident)
            .where(
                Incident.status.notin_(
                    [IncidentStatus.closed, IncidentStatus.rejected]
                )
            )
        )
    ).scalar_one()

    critical_incidents = (
        await db.execute(
            select(func.count())
            .select_from(Incident)
            .where(Incident.severity == IncidentSeverity.critical)
        )
    ).scalar_one()

    high_incidents = (
        await db.execute(
            select(func.count())
            .select_from(Incident)
            .where(Incident.severity == IncidentSeverity.high)
        )
    ).scalar_one()

    incidents_24h = (
        await db.execute(
            select(func.count())
            .select_from(Incident)
            .where(Incident.created_at >= since_24h)
        )
    ).scalar_one()

    incidents_7d = (
        await db.execute(
            select(func.count())
            .select_from(Incident)
            .where(Incident.created_at >= since_7d)
        )
    ).scalar_one()

    # Incidents by severity
    sev_result = await db.execute(
        select(Incident.severity, func.count().label("count")).group_by(
            Incident.severity
        )
    )
    incidents_by_severity = {row.severity.value: row.count for row in sev_result}

    # Incidents by status
    status_result = await db.execute(
        select(Incident.status, func.count().label("count")).group_by(
            Incident.status
        )
    )
    incidents_by_status = {row.status.value: row.count for row in status_result}

    # Incidents by category
    cat_result = await db.execute(
        select(Incident.category, func.count().label("count")).group_by(
            Incident.category
        )
    )
    incidents_by_category = {row.category.value: row.count for row in cat_result}

    # --- Agents ----------------------------------------------------------
    total_agents = (
        await db.execute(select(func.count()).select_from(Agent))
    ).scalar_one()

    active_agents = (
        await db.execute(
            select(func.count())
            .select_from(Agent)
            .where(Agent.status == AgentStatus.active)
        )
    ).scalar_one()

    agent_runs_total = (
        await db.execute(select(func.count()).select_from(AgentRun))
    ).scalar_one()

    agent_runs_running = (
        await db.execute(
            select(func.count())
            .select_from(AgentRun)
            .where(AgentRun.status == AgentRunStatus.running)
        )
    ).scalar_one()

    agent_runs_failed = (
        await db.execute(
            select(func.count())
            .select_from(AgentRun)
            .where(AgentRun.status == AgentRunStatus.failed)
        )
    ).scalar_one()

    agent_runs_circuit_broken = (
        await db.execute(
            select(func.count())
            .select_from(AgentRun)
            .where(AgentRun.status == AgentRunStatus.circuit_broken)
        )
    ).scalar_one()

    # --- Approvals --------------------------------------------------------
    total_approvals = (
        await db.execute(select(func.count()).select_from(Approval))
    ).scalar_one()

    pending_approvals = (
        await db.execute(
            select(func.count())
            .select_from(Approval)
            .where(Approval.status == ApprovalStatus.pending)
        )
    ).scalar_one()

    # --- Knowledge base --------------------------------------------------
    total_documents = (
        await db.execute(select(func.count()).select_from(Document))
    ).scalar_one()

    indexed_documents = (
        await db.execute(
            select(func.count())
            .select_from(Document)
            .where(Document.status == DocumentStatus.indexed)
        )
    ).scalar_one()

    total_chunks = (
        await db.execute(select(func.count()).select_from(DocumentChunk))
    ).scalar_one()

    # --- Stations / IoT --------------------------------------------------
    total_stations = (
        await db.execute(select(func.count()).select_from(StationObservation))
    ).scalar_one()

    distinct_stations = (
        await db.execute(
            select(func.count(func.distinct(StationObservation.station_id)))
        )
    ).scalar_one()

    stations_24h = (
        await db.execute(
            select(func.count())
            .select_from(StationObservation)
            .where(StationObservation.recorded_at >= since_24h)
        )
    ).scalar_one()

    # --- Security --------------------------------------------------------
    total_security_events = (
        await db.execute(select(func.count()).select_from(SecurityEvent))
    ).scalar_one()

    security_events_24h = (
        await db.execute(
            select(func.count())
            .select_from(SecurityEvent)
            .where(SecurityEvent.timestamp >= since_24h)
        )
    ).scalar_one()

    # --- Audit chain -----------------------------------------------------
    total_audit_events = (
        await db.execute(select(func.count()).select_from(AuditEvent))
    ).scalar_one()

    audit_events_24h = (
        await db.execute(
            select(func.count())
            .select_from(AuditEvent)
            .where(AuditEvent.created_at >= since_24h)
        )
    ).scalar_one()

    return {
        "generated_at": now.isoformat(),
        "incidents": {
            "total": total_incidents,
            "open": open_incidents,
            "critical": critical_incidents,
            "high": high_incidents,
            "new_24h": incidents_24h,
            "new_7d": incidents_7d,
            "by_severity": incidents_by_severity,
            "by_status": incidents_by_status,
            "by_category": incidents_by_category,
        },
        "agents": {
            "total": total_agents,
            "active": active_agents,
            "runs_total": agent_runs_total,
            "runs_running": agent_runs_running,
            "runs_failed": agent_runs_failed,
            "runs_circuit_broken": agent_runs_circuit_broken,
        },
        "approvals": {
            "total": total_approvals,
            "pending": pending_approvals,
        },
        "knowledge": {
            "total_documents": total_documents,
            "indexed_documents": indexed_documents,
            "total_chunks": total_chunks,
        },
        "stations": {
            "total_observations": total_stations,
            "distinct_stations": distinct_stations,
            "observations_24h": stations_24h,
        },
        "security": {
            "total_events": total_security_events,
            "events_24h": security_events_24h,
        },
        "audit": {
            "total_events": total_audit_events,
            "events_24h": audit_events_24h,
        },
    }
