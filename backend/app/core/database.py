"""SQLAlchemy async database engine and session dependency."""
from __future__ import annotations

import logging
from pathlib import Path
from typing import AsyncGenerator

from sqlalchemy import Column, inspect, text
from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase

from app.config import settings

logger = logging.getLogger(__name__)


class Base(DeclarativeBase):
    pass


def _get_engine():
    db_url = settings.database_url
    # Ensure data directory exists for SQLite
    if "sqlite" in db_url:
        db_path_str = db_url.split("///")[-1]
        db_path = Path(db_path_str)
        db_path.parent.mkdir(parents=True, exist_ok=True)
    return create_async_engine(
        db_url,
        echo=settings.app_env == "development",
        connect_args={"check_same_thread": False} if "sqlite" in db_url else {},
    )


engine = _get_engine()

AsyncSessionLocal = async_sessionmaker(
    engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autocommit=False,
    autoflush=False,
)


async def create_tables() -> None:
    """Create all database tables and apply additive column migrations.

    ``create_all`` only creates tables that do not exist yet; it never adds a
    column to a table that is already there. Without the migration step below
    a deployed database would keep the old schema and every query touching a
    newly added column would fail at runtime.
    """
    # Import all models so they are registered with Base
    import app.models  # noqa: F401

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await conn.run_sync(_apply_additive_migrations)


def _apply_additive_migrations(conn) -> None:
    """Add any model column that is missing from an existing table.

    Only additive changes are applied (new nullable/defaulted columns).
    Destructive changes such as drops or type rewrites are deliberately out
    of scope and need an explicit migration.
    """
    inspector = inspect(conn)
    existing_tables = set(inspector.get_table_names())

    for table in Base.metadata.sorted_tables:
        if table.name not in existing_tables:
            continue

        existing_columns = {c["name"] for c in inspector.get_columns(table.name)}
        for column in table.columns:
            if column.name in existing_columns:
                continue

            ddl = _add_column_ddl(table.name, column)
            if ddl is None:
                continue

            logger.info("Applying additive migration: %s", ddl)
            conn.execute(text(ddl))

    _normalise_circuit_breaker_agent_ids(conn)
    _backfill_audit_event_sequence(conn)


def _backfill_audit_event_sequence(conn) -> None:
    """Give every existing audit event its position in the chain.

    The audit chain is ordered by ``sequence``. An older deployment stored
    only the timestamp, so the existing rows all carry the default value of
    zero after the column is added. Re-numbering them by their original
    timestamp restores the order they were written in, which keeps the chain
    verifiable after the upgrade.
    """
    inspector = inspect(conn)
    if "audit_events" not in set(inspector.get_table_names()):
        return

    columns = {c["name"] for c in inspector.get_columns("audit_events")}
    if "sequence" not in columns:
        return

    rows = conn.execute(
        text("SELECT id, sequence FROM audit_events ORDER BY created_at ASC, id ASC")
    ).fetchall()
    if not rows:
        return

    if all((row.sequence or 0) > 0 for row in rows):
        # Already numbered; nothing to do.
        return

    logger.info("Backfilling audit event sequence for %d rows.", len(rows))
    for position, row in enumerate(rows, start=1):
        conn.execute(
            text("UPDATE audit_events SET sequence = :sequence WHERE id = :row_id"),
            {"sequence": position, "row_id": row[0]},
        )


def _normalise_circuit_breaker_agent_ids(conn) -> None:
    """Align persisted circuit breaker rows with the agent run ids.

    Breakers were first keyed on the registered agent id (`triage`), but the
    telemetry table records runs under the implementation id
    (`triage_agent`). Without this step an existing deployment would show a
    tripped breaker as closed, because the row would not be found under the
    id the operator sees.
    """
    inspector = inspect(conn)
    if "circuit_breaker_states" not in set(inspector.get_table_names()):
        return

    rows = conn.execute(
        text("SELECT id, agent_id FROM circuit_breaker_states")
    ).fetchall()

    for row_id, agent_id in rows:
        if not agent_id or agent_id.endswith("_agent"):
            continue
        new_agent_id = f"{agent_id}_agent"
        logger.info(
            "Normalising circuit breaker id: %s -> %s", agent_id, new_agent_id
        )
        conn.execute(
            text(
                "UPDATE circuit_breaker_states "
                "SET agent_id = :new_id WHERE id = :row_id"
            ),
            {"new_id": new_agent_id, "row_id": row_id},
        )


def _add_column_ddl(table_name: str, column: Column) -> str | None:
    """Build the ALTER TABLE statement for one missing column."""
    try:
        column_type = column.type.compile(dialect=engine.dialect)
    except Exception:  # pragma: no cover - exotic types are skipped
        logger.warning(
            "Skipping migration for %s.%s: unsupported type", table_name, column.name
        )
        return None

    parts = [f'ALTER TABLE {table_name} ADD COLUMN "{column.name}" {column_type}']

    default = column.default
    if default is not None and getattr(default, "is_scalar", False):
        value = default.arg
        if isinstance(value, bool):
            parts.append("DEFAULT " + ("1" if value else "0"))
        elif isinstance(value, (int, float)):
            parts.append(f"DEFAULT {value}")
        elif isinstance(value, str):
            escaped = value.replace("'", "''")
            parts.append(f"DEFAULT '{escaped}'")

    if not column.nullable:
        parts.append("NOT NULL")

    return " ".join(parts)


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    """FastAPI dependency: provides an async database session."""
    async with AsyncSessionLocal() as session:
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise
        finally:
            await session.close()
