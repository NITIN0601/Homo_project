"""
Shared FastAPI Dependencies and Rate Limiting Infrastructure.
"""

from fastapi import Request
from fastapi.responses import JSONResponse
from slowapi import Limiter
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address

from core.config import settings


def _client_address(request: Request) -> str:
    return request.headers.get("x-real-ip") or get_remote_address(request)


limiter = Limiter(key_func=_client_address, storage_uri=settings.RATE_LIMIT_STORAGE_URI)


def rate_limit_handler(request: Request, exc: RateLimitExceeded):
    return JSONResponse(
        status_code=429,
        content={
            "detail": "Rate limit exceeded. Please wait and try again.",
            "retry_after": str(exc.limit),
        },
    )


__all__ = ["limiter", "rate_limit_handler", "RateLimitExceeded"]
