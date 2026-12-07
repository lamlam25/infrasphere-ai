"""
AgentOps Router: Agent lifecycle management, run tracing,
circuit breaker status, and observability metrics.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.agentops.circuit_breaker import CircuitBreaker
from app.agentops.tracing import trace_manager
from app.core.audit import create_audit_event
from app.core.database import get_db
from app.core.exceptions import NotFoundError
from app.core.security import get_current_user, require_role
from app.models.agent import Agent
from app.models.event import (
    AgentEvent,
    AgentRun,
    AgentRunStatus,
    CircuitBreakerState,
)
from app.models.user import User

router = APIRouter(tags=["agentops"])
circuit_breaker = CircuitBreaker()


def _run_id_for_agent(agent_id: str) -> str:
    """Return the agent id used in agent run rows for a registered agent.

    Agent runs are recorded under the implementation name (`triage_agent`),
    while the Agent table stores the registered agent (`triage`). The circuit
    breaker controls are keyed on the run id so that the id shown in the
    telemetry table is the id an operator can actually trip and reset.
    """
    if agent_id.endswith("_agent"):
        return agent_id
    return f"{agent_id}_agent"


@router.get("/agent-runs")
async def list_agent_runs(
    incident_id: Optional[str] = None,
    status: Optional[str] = None,
    limit: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """List agent execution runs with filtering."""
    stmt = select(AgentRun).order_by(AgentRun.started_at.desc()).limit(limit)
    if incident_id:
        stmt = stmt.where(AgentRun.incident_id == incident_id)
    if status:
        try:
            stmt = stmt.where(AgentRun.status == AgentRunStatus(status.lower()))
        except ValueError:
            pass

    res = await db.execute(stmt)
    runs = res.scalars().all()
    return [
        {
            "id": r.id,
            "incident_id": r.incident_id,
            "agent_id": r.agent_id,
            "workflow_id": r.workflow_id,
            "status": r.status.value if hasattr(r.status, "value") else str(r.status),
            "step_count": r.step_count,
            "retry_count": r.retry_count,
            "error_message": r.error_message,
            "started_at": r.started_at.isoformat() if r.started_at else None,
            "completed_at": r.completed_at.isoformat() if r.completed_at else None,
        }
        for r in runs
    ]


@router.get("/agent-runs/{id}")
async def get_agent_run(
    id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    res = await db.execute(select(AgentRun).where(AgentRun.id == id))
    run = res.scalar_one_or_none()
    if not run:
        raise NotFoundError(f"Agent run '{id}' not found")

    res_events = await db.execute(select(AgentEvent).where(AgentEvent.run_id == id))
    events = res_events.scalars().all()

    return {
        "id": run.id,
        "incident_id": run.incident_id,
        "agent_id": run.agent_id,
        "workflow_id": run.workflow_id,
        "status": run.status.value if hasattr(run.status, "value") else str(run.status),
        "step_count": run.step_count,
        "retry_count": run.retry_count,
        "error_message": run.error_message,
        "started_at": run.started_at.isoformat() if run.started_at else None,
        "completed_at": run.completed_at.isoformat() if run.completed_at else None,
        "events": [
            {
                "id": e.id,
                "event_type": e.event_type,
                "payload": e.payload_json or {},
                "timestamp": e.timestamp.isoformat() if e.timestamp else None,
            }
            for e in events
        ],
    }


@router.get("/agent-runs/{id}/traces")
async def get_run_traces(
    id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Retrieve detailed execution trace spans for an agent run."""
    traces = trace_manager.get_traces_for_run(id)
    if not traces:
        # Fallback trace synthesized from run record
        res = await db.execute(select(AgentRun).where(AgentRun.id == id))
        run = res.scalar_one_or_none()
        if run:
            traces = [
                {
                    "span_id": f"SPAN-{run.id[-4:]}-1",
                    "run_id": run.id,
                    "agent_id": run.agent_id,
                    "operation": "agent_execution",
                    "status": "success" if run.status == AgentRunStatus.completed else "error",
                    "duration_ms": 180,
                    "started_at": run.started_at.isoformat() if run.started_at else None,
                    "ended_at": run.completed_at.isoformat() if run.completed_at else None,
                }
            ]
    return traces


@router.post("/agent-runs/{id}/pause")
async def pause_agent_run(
    id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("manager", "admin")),
):
    """Pause an active agent execution."""
    await db.execute(
        update(AgentRun)
        .where(AgentRun.id == id)
        .values(status=AgentRunStatus.paused)
    )
    await db.commit()
    return {"success": True, "run_id": id, "status": "paused"}


@router.post("/agent-runs/{id}/resume")
async def resume_agent_run(
    id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("manager", "admin")),
):
    """Resume a paused agent execution."""
    await db.execute(
        update(AgentRun)
        .where(AgentRun.id == id)
        .values(status=AgentRunStatus.running)
    )
    await db.commit()
    return {"success": True, "run_id": id, "status": "running"}


@router.post("/agent-runs/{id}/cancel")
async def cancel_agent_run(
    id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("manager", "admin")),
):
    """Cancel an agent execution."""
    await db.execute(
        update(AgentRun)
        .where(AgentRun.id == id)
        .values(status=AgentRunStatus.cancelled)
    )
    await db.commit()
    return {"success": True, "run_id": id, "status": "cancelled"}


@router.get("/agentops/metrics")
async def get_agentops_metrics(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Aggregated AgentOps telemetry and quality metrics."""
    res = await db.execute(select(AgentRun))
    runs = res.scalars().all()

    total = len(runs)
    completed = sum(1 for r in runs if r.status == AgentRunStatus.completed)
    failed = sum(1 for r in runs if r.status == AgentRunStatus.failed)
    paused = sum(1 for r in runs if r.status == AgentRunStatus.paused)
    circuit_broken = sum(1 for r in runs if r.status == AgentRunStatus.circuit_broken)

    # With no runs there is no success rate to report. Returning 100.0 would
    # present an empty system as a perfect one.
    success_rate = round((completed / total * 100), 1) if total > 0 else None

    # Average duration is computed from real run timestamps.
    durations = [
        r.duration_ms
        for r in runs
        if getattr(r, "duration_ms", None) is not None
    ]
    average_duration_ms = (
        round(sum(durations) / len(durations)) if durations else None
    )

    return {
        "total_runs": total,
        "completed": completed,
        "failed": failed,
        "paused": paused,
        "circuit_broken": circuit_broken,
        "success_rate_percent": success_rate,
        "average_duration_ms": average_duration_ms,
        "circuit_breaker_thresholds": {
            "max_steps": circuit_breaker.config.max_steps,
            "max_retries": circuit_breaker.config.max_retries,
            "max_duration_seconds": circuit_breaker.config.max_duration_seconds,
            "max_repeated_calls": circuit_breaker.config.max_repeated_calls,
        },
    }


# ---------------------------------------------------------------------------
# Frontend-facing aliases under /agentops.
#
# The React AgentOps page calls /agentops/runs, /agentops/spans and
# /agentops/circuit-breakers. These routes reuse the same queries and the
# same CircuitBreaker thresholds as the /agent-runs and /agentops/metrics
# routes, so there is a single source of truth for the telemetry.
# ---------------------------------------------------------------------------


@router.get("/agentops/runs")
async def agentops_list_runs(
    incident_id: Optional[str] = None,
    agent_id: Optional[str] = None,
    status: Optional[str] = None,
    limit: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """List agent execution runs for the AgentOps telemetry table."""
    stmt = select(AgentRun).order_by(AgentRun.started_at.desc()).limit(limit)
    if incident_id:
        stmt = stmt.where(AgentRun.incident_id == incident_id)
    if agent_id:
        stmt = stmt.where(AgentRun.agent_id == agent_id)
    if status:
        try:
            stmt = stmt.where(AgentRun.status == AgentRunStatus(status.lower()))
        except ValueError:
            pass

    runs = (await db.execute(stmt)).scalars().all()
    return [
        {
            "id": r.id,
            "incident_id": r.incident_id,
            "agent_id": r.agent_id,
            "workflow_id": r.workflow_id,
            "status": r.status.value if hasattr(r.status, "value") else str(r.status),
            "step_count": r.step_count,
            "retry_count": r.retry_count,
            "duration_ms": getattr(r, "duration_ms", None),
            "error_message": r.error_message,
            "started_at": r.started_at.isoformat() if r.started_at else None,
            "completed_at": r.completed_at.isoformat() if r.completed_at else None,
        }
        for r in runs
    ]


@router.get("/agentops/spans")
async def agentops_list_spans(
    run_id: Optional[str] = None,
    limit: int = Query(200, ge=1, le=1000),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Return execution trace spans for one run or across all runs.

    Spans are read from the persisted AgentEvent rows so they survive a
    process restart; the in-memory trace manager is used only to enrich
    spans with live timing when it still holds them.
    """
    if run_id:
        stmt = (
            select(AgentEvent, AgentRun.agent_id)
            .join(AgentRun, AgentEvent.run_id == AgentRun.id)
            .where(AgentEvent.run_id == run_id)
            .order_by(AgentEvent.timestamp.asc())
        )
    else:
        stmt = (
            select(AgentEvent, AgentRun.agent_id)
            .join(AgentRun, AgentEvent.run_id == AgentRun.id)
            .order_by(AgentEvent.timestamp.desc())
            .limit(limit)
        )
    rows = (await db.execute(stmt)).all()

    live_spans = trace_manager.get_traces_for_run(run_id) if run_id else []

    spans = []
    for e, agent_id in rows:
        spans.append(
            {
                "span_id": e.id,
                "run_id": e.run_id,
                "parent_span_id": None,
                "operation": e.event_type,
                "agent_id": agent_id,
                "status": e.event_type,
                "payload": e.payload_json or {},
                "timestamp": e.timestamp.isoformat() if e.timestamp else None,
                "duration_ms": None,
            }
        )

    if not spans and live_spans:
        spans = [
            {
                "span_id": s.get("span_id"),
                "run_id": s.get("run_id"),
                "parent_span_id": s.get("parent_span_id"),
                "operation": s.get("operation"),
                "agent_id": s.get("agent_id"),
                "status": s.get("status"),
                "payload": {
                    "input_summary": s.get("input_summary"),
                    "output_summary": s.get("output_summary"),
                    "error": s.get("error"),
                },
                "timestamp": (
                    s.get("started_at").isoformat()
                    if hasattr(s.get("started_at"), "isoformat")
                    else s.get("started_at")
                ),
                "duration_ms": s.get("duration_ms"),
            }
            for s in live_spans
        ]

    return spans


async def _get_or_create_breaker(
    db: AsyncSession, agent_id: str
) -> CircuitBreakerState:
    """Fetch the persisted breaker row, creating a closed one if absent."""
    res = await db.execute(
        select(CircuitBreakerState).where(
            CircuitBreakerState.agent_id == agent_id
        )
    )
    state = res.scalar_one_or_none()
    if state is None:
        state = CircuitBreakerState(agent_id=agent_id, state="closed")
        db.add(state)
        await db.flush()
    return state


@router.get("/agentops/circuit-breakers")
async def agentops_list_circuit_breakers(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """List the circuit breaker state for every registered agent.

    The breaker controls are keyed by the same agent id that agent runs are
    recorded under (for example `triage_agent`), because that is the id an
    operator sees in the telemetry table and the id the trip/reset endpoints
    must accept. The registered Agent row supplies the display name.
    """
    res_agents = await db.execute(select(Agent))
    agents = res_agents.scalars().all()

    res_states = await db.execute(select(CircuitBreakerState))
    states = {s.agent_id: s for s in res_states.scalars().all()}

    # Distinct agent ids actually present in the run history.
    res_run_agents = await db.execute(
        select(AgentRun.agent_id).distinct().where(AgentRun.agent_id.is_not(None))
    )
    run_agent_ids = [row[0] for row in res_run_agents.all() if row[0]]

    # Map a run agent id back to its registered agent row for the display name.
    agent_by_run_id = {
        _run_id_for_agent(agent.id): agent for agent in agents
    }

    # Every registered agent must be controllable, including one that has not
    # recorded a run yet (for example the SecureAI Guardian). Build the roster
    # from the registered agents, then add any run id without a registered
    # agent so no historical agent is silently dropped.
    roster: List[str] = []
    for agent in agents:
        run_id = _run_id_for_agent(agent.id)
        if run_id not in roster:
            roster.append(run_id)
    for run_agent_id in run_agent_ids:
        if run_agent_id not in roster:
            roster.append(run_agent_id)

    cfg = circuit_breaker.config
    results = []
    for run_agent_id in roster:
        agent = agent_by_run_id.get(run_agent_id)
        state = states.get(run_agent_id)
        results.append(
            {
                "agent_id": run_agent_id,
                "agent_name": agent.name if agent else run_agent_id,
                "state": state.state if state else "closed",
                "reason": state.reason if state else None,
                "trip_count": state.trip_count if state else 0,
                "tripped_at": (
                    state.tripped_at.isoformat()
                    if state and state.tripped_at
                    else None
                ),
                "updated_at": (
                    state.updated_at.isoformat()
                    if state and state.updated_at
                    else None
                ),
                "limits": {
                    "max_steps": cfg.max_steps,
                    "max_retries": cfg.max_retries,
                    "max_duration_seconds": cfg.max_duration_seconds,
                    "max_repeated_calls": cfg.max_repeated_calls,
                },
            }
        )
    return results


class CircuitBreakerAction(BaseModel):
    reason: Optional[str] = None


async def _resolve_breaker_agent_id(db: AsyncSession, agent_id: str) -> str:
    """Resolve the id a breaker control is keyed on.

    Operators address breakers by the agent id shown in the telemetry table
    (`triage_agent`). A registered agent id (`triage`) is accepted as an
    alias and mapped to the matching run id, so both forms work.
    """
    res_run_agents = await db.execute(
        select(AgentRun.agent_id).distinct().where(AgentRun.agent_id.is_not(None))
    )
    run_agent_ids = {row[0] for row in res_run_agents.all() if row[0]}

    if agent_id in run_agent_ids:
        return agent_id

    mapped = _run_id_for_agent(agent_id)
    if mapped in run_agent_ids:
        return mapped

    # No run history yet — fall back to the registered agent row. The Agent
    # table stores the registered id (`security_guardian`) while the breaker
    # row is keyed on the run-id form (`security_guardian_agent`), so strip the
    # `_agent` suffix to find the registered row and always return the run-id
    # form.
    candidates = [agent_id]
    if agent_id.endswith("_agent"):
        candidates.append(agent_id[: -len("_agent")])
    else:
        candidates.append(_run_id_for_agent(agent_id))

    for candidate in candidates:
        res_agent = await db.execute(select(Agent).where(Agent.id == candidate))
        if res_agent.scalar_one_or_none() is not None:
            return _run_id_for_agent(candidate)

    raise NotFoundError(f"Agent '{agent_id}' not found")


@router.post("/agentops/circuit-breakers/{agent_id}/trip")
async def agentops_trip_circuit_breaker(
    agent_id: str,
    req: Optional[CircuitBreakerAction] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("manager", "admin")),
):
    """Trip an agent's circuit breaker, persisting the open state.

    The trip is written to the audit chain: opening a breaker stops an agent
    from acting, so the decision has to be traceable and tamper-evident.
    """
    breaker_id = await _resolve_breaker_agent_id(db, agent_id)

    state = await _get_or_create_breaker(db, breaker_id)
    state.state = "open"
    state.reason = (req.reason if req else None) or "Manual operator trip"
    state.trip_count = (state.trip_count or 0) + 1
    state.tripped_at = datetime.now(timezone.utc)

    await create_audit_event(
        db=db,
        actor=current_user.id,
        event_type="circuit_breaker_tripped",
        entity_type="agent",
        entity_id=breaker_id,
        payload_json={
            "state": state.state,
            "reason": state.reason,
            "trip_count": state.trip_count,
            "tripped_at": state.tripped_at.isoformat(),
        },
    )
    await db.commit()
    await db.refresh(state)

    return {
        "success": True,
        "agent_id": breaker_id,
        "state": state.state,
        "reason": state.reason,
        "tripped_at": state.tripped_at.isoformat() if state.tripped_at else None,
    }


@router.post("/agentops/circuit-breakers/{agent_id}/reset")
async def agentops_reset_circuit_breaker(
    agent_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("manager", "admin")),
):
    """Reset an agent's circuit breaker back to closed.

    The reset is written to the audit chain, so re-enabling an agent that
    was stopped is as traceable as stopping it.
    """
    breaker_id = await _resolve_breaker_agent_id(db, agent_id)

    state = await _get_or_create_breaker(db, breaker_id)
    state.state = "closed"
    state.reason = None
    state.tripped_at = None

    await create_audit_event(
        db=db,
        actor=current_user.id,
        event_type="circuit_breaker_reset",
        entity_type="agent",
        entity_id=breaker_id,
        payload_json={"state": state.state},
    )
    await db.commit()
    await db.refresh(state)

    return {
        "success": True,
        "agent_id": breaker_id,
        "state": state.state,
        "reason": state.reason,
    }
