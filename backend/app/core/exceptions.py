"""Custom exceptions and FastAPI exception handlers."""
from __future__ import annotations

from fastapi import FastAPI, Request, status
from fastapi.responses import JSONResponse


class InfraSphereException(Exception):
    status_code: int = status.HTTP_500_INTERNAL_SERVER_ERROR
    detail: str = "An unexpected error occurred"

    def __init__(self, detail: str | None = None, status_code: int | None = None):
        self.detail = detail or self.__class__.detail
        if status_code is not None:
            self.status_code = status_code
        super().__init__(self.detail)


class NotFoundError(InfraSphereException):
    status_code = status.HTTP_404_NOT_FOUND
    detail = "Resource not found"


class UnauthorizedError(InfraSphereException):
    status_code = status.HTTP_401_UNAUTHORIZED
    detail = "Authentication required"


class ForbiddenError(InfraSphereException):
    status_code = status.HTTP_403_FORBIDDEN
    detail = "Insufficient permissions"


class ConflictError(InfraSphereException):
    status_code = status.HTTP_409_CONFLICT
    detail = "Resource conflict"


class ValidationError(InfraSphereException):
    # Starlette renamed this constant to HTTP_422_UNPROCESSABLE_CONTENT.
    # The newer name is used when available so the deprecation warning does
    # not fire. The deprecated name is only touched when the new one is
    # genuinely absent — referencing it eagerly would still raise the
    # deprecation warning on modern Starlette.
    status_code = (
        status.HTTP_422_UNPROCESSABLE_CONTENT
        if hasattr(status, "HTTP_422_UNPROCESSABLE_CONTENT")
        else 422
    )
    detail = "Validation error"


class ServiceUnavailableError(InfraSphereException):
    status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    detail = "Service temporarily unavailable"


def register_exception_handlers(app: FastAPI) -> None:
    """Register all exception handlers on the FastAPI app."""

    @app.exception_handler(InfraSphereException)
    async def infrasphere_exception_handler(
        request: Request, exc: InfraSphereException
    ) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content={"detail": exc.detail, "type": type(exc).__name__},
        )

    @app.exception_handler(Exception)
    async def generic_exception_handler(
        request: Request, exc: Exception
    ) -> JSONResponse:
        # Never leak stack traces
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={"detail": "Internal server error", "type": "InternalServerError"},
        )
