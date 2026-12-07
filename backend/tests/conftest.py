"""Test fixtures: every test runs against a throwaway database.

Without this the suite runs against the developer's real ``data/infrasphere.db``
and every test that writes an audit event or an approval mutates it. That
makes the suite order dependent, and it also means a test that asserts on the
audit chain can fail simply because the local database already had events in
it.

The database URL is redirected before ``app.main`` is imported, because the
engine and the settings object are created at import time.
"""
from __future__ import annotations

import os
import tempfile
from pathlib import Path

import pytest

# A temporary file keeps the SQLite engine on the same code path as the
# deployed application (a real file, not an in-memory database) while leaving
# the developer's own database untouched.
_TMP_DIR = tempfile.mkdtemp(prefix="infrasphere-tests-")
_DB_PATH = Path(_TMP_DIR) / "test.db"

os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{_DB_PATH.as_posix()}"
os.environ.setdefault("APP_ENV", "development")
os.environ.setdefault("ENABLE_DEMO_DATA", "true")
os.environ.setdefault("JWT_SECRET", "test-secret-key-for-the-infrasphere-suite-0001")
os.environ.setdefault("LLM_PROVIDER", "mock")
os.environ.setdefault("EMBEDDING_PROVIDER", "mock")

# The settings object is cached at import time; clear any value that was read
# before this module ran (for example when pytest imports plugins first).
from app.config import get_settings  # noqa: E402

get_settings.cache_clear()


@pytest.fixture(scope="session", autouse=True)
def _isolated_database():
    """Create and seed the temporary database once for the whole session.

    The application's ``lifespan`` hook is what creates the schema and seeds
    the demo dataset, but the ASGI transport used by the tests does not run
    lifespan events. The schema and the seed therefore have to be applied
    explicitly here, or every query fails with "no such table".
    """
    import asyncio

    from app.core.database import AsyncSessionLocal, create_tables
    from app.seed.demo_data import seed_all_data

    settings = get_settings()
    assert settings.database_url.endswith("test.db"), (
        "the test suite must not run against the development database"
    )

    async def _prepare() -> None:
        await create_tables()
        async with AsyncSessionLocal() as session:
            await seed_all_data(session)

    # A dedicated loop keeps the setup independent from the event loop that
    # pytest-asyncio creates for the individual tests.
    loop = asyncio.new_event_loop()
    try:
        loop.run_until_complete(_prepare())
    finally:
        loop.close()
    yield
