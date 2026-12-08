"""Sequential, human-readable IDs such as INC-0042 or ASSET-0150."""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession


async def next_prefixed_id(db: AsyncSession, column, prefix: str, width: int = 4) -> str:
    """Return one past the highest numeric ID that starts with ``prefix-``.

    Counting rows is not safe: the seed data uses non-contiguous IDs and rows
    can be deleted, so ``count + 1`` can reproduce an ID that already exists
    and the insert then fails on the primary key.
    """
    result = await db.execute(select(column))
    highest = 0
    for (value,) in result.all():
        head, _, number = (value or "").partition("-")
        if head == prefix and number.isdigit():
            highest = max(highest, int(number))
    return f"{prefix}-{(highest + 1):0{width}d}"
