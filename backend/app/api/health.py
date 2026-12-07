"""Health check router."""
from __future__ import annotations

import os
from datetime import datetime, timezone

from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.database import get_db

router = APIRouter(tags=["health"])


@router.get("/health")
async def health_check(db: AsyncSession = Depends(get_db)):
    db_status = "ok"
    try:
        await db.execute(text("SELECT 1"))
    except Exception:
        db_status = "error"

    return {
        "status": "ok",
        "version": settings.version,
        "db": db_status,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "environment": settings.app_env,
        # The commit the running image was built from. Render sets this at
        # build time, so a deploy can be confirmed from outside without
        # guessing which build is live.
        "commit": os.environ.get("RENDER_GIT_COMMIT", "unknown")[:8],
    }
