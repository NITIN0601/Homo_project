"""
Security, Cryptography & RBAC Dependencies for FastAPI.
Provides role verification, password hashing, and token parsing.
"""

import base64
import hashlib
import hmac
import json
import logging
import os
import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import Depends, Header, HTTPException, status

from core.config import settings

logger = logging.getLogger("security")

# SSOT for email validation across auth and calendar services
EMAIL_REGEX = re.compile(r"^[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+$")

# In-memory and persistent revocation blocklist: jti -> expires_at_timestamp
_REVOKED_TOKENS: dict[str, float] = {}


def _get_persistent_revocations() -> dict[str, float]:
    """Loads revoked tokens from persistent store, merging into in-memory cache."""
    global _REVOKED_TOKENS
    try:
        from services.data_store import load_json

        persisted = load_json("revoked_tokens.json", default={})
        if isinstance(persisted, dict):
            now = datetime.now(timezone.utc).timestamp()
            # Prune expired tokens during load
            valid = {k: v for k, v in persisted.items() if isinstance(v, (int, float)) and v > now}
            _REVOKED_TOKENS.update(valid)
    except Exception as exc:
        logger.debug(f"Could not load persistent token revocations: {exc}")
    return _REVOKED_TOKENS


def revoke_token(jti: str, expires_at: float | None = None) -> None:
    """Revokes a JWT token by its unique identifier (JTI), persisting across worker processes."""
    if not jti:
        return
    exp = expires_at if expires_at else (datetime.now(timezone.utc).timestamp() + 86400 * 7)
    _REVOKED_TOKENS[jti] = exp
    try:
        from services.data_store import load_json, save_json

        persisted = load_json("revoked_tokens.json", default={})
        if isinstance(persisted, dict):
            persisted[jti] = exp
            save_json("revoked_tokens.json", persisted)
    except Exception as exc:
        logger.warning(f"Could not persist revoked token JTI {jti}: {exc}")


def is_token_revoked(jti: str | None) -> bool:
    """Checks if a token JTI has been revoked, pruning expired revocation records."""
    if not jti:
        return False
    now = datetime.now(timezone.utc).timestamp()
    exp = _REVOKED_TOKENS.get(jti)
    if exp is None:
        # Check persistent storage for tokens revoked by another worker process
        _get_persistent_revocations()
        exp = _REVOKED_TOKENS.get(jti)

    if exp is None:
        return False
    if now > exp:
        _REVOKED_TOKENS.pop(jti, None)
        return False
    return True


def b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("utf-8")


def b64url_decode(s: str) -> bytes:
    padding = "=" * (4 - (len(s) % 4)) if len(s) % 4 != 0 else ""
    return base64.urlsafe_b64decode(s + padding)


def hash_password(password: str, salt: str | None = None) -> tuple[str, str]:
    if len(password) < 8:
        raise ValueError("Password must be at least 8 characters.")
    if not re.search(r"[A-Za-z]", password) or not re.search(r"[0-9!@#$%^&*(),.?\":{}|<>]", password):
        raise ValueError("Password must contain at least one letter and at least one number or symbol.")
    if salt is None:
        salt = os.urandom(16).hex()
    pwd_bytes = password.encode("utf-8")
    salt_bytes = salt.encode("utf-8")
    key = hashlib.pbkdf2_hmac("sha256", pwd_bytes, salt_bytes, 100_000)
    return key.hex(), salt


def verify_password(password: str, stored_hash: str, stored_salt: str) -> bool:
    try:
        calc_hash, _ = hash_password(password, stored_salt)
        return hmac.compare_digest(calc_hash, stored_hash)
    except ValueError:
        return False


def create_access_token(
    payload: dict[str, Any],
    expires_days: int = settings.ACCESS_TOKEN_EXPIRE_DAYS,
    *,
    expires_minutes: int | None = None,
) -> str:
    header = {"alg": "HS256", "typ": "JWT"}
    lifetime = timedelta(minutes=expires_minutes) if expires_minutes is not None else timedelta(days=expires_days)
    exp = datetime.now(timezone.utc) + lifetime
    token_jti = payload.get("jti") or uuid.uuid4().hex
    body = {
        **payload,
        "iss": "ehr-platform",
        "aud": "ehr-client",
        "jti": token_jti,
        "exp": int(exp.timestamp()),
    }

    h_b64 = b64url_encode(json.dumps(header).encode("utf-8"))
    p_b64 = b64url_encode(json.dumps(body).encode("utf-8"))
    sig_input = f"{h_b64}.{p_b64}".encode()
    secret_bytes = settings.JWT_SECRET.encode("utf-8")

    sig = hmac.new(secret_bytes, sig_input, hashlib.sha256).digest()
    sig_b64 = b64url_encode(sig)
    return f"{h_b64}.{p_b64}.{sig_b64}"


def verify_access_token(token: str) -> dict[str, Any] | None:
    try:
        parts = token.strip().split(".")
        if len(parts) != 3:
            return None
        h_b64, p_b64, sig_b64 = parts

        # Verify algorithm header strictly
        header_bytes = b64url_decode(h_b64)
        header = json.loads(header_bytes.decode("utf-8"))
        if header.get("alg") != "HS256" or header.get("typ") != "JWT":
            return None

        sig_input = f"{h_b64}.{p_b64}".encode()
        secret_bytes = settings.JWT_SECRET.encode("utf-8")

        expected_sig = hmac.new(secret_bytes, sig_input, hashlib.sha256).digest()
        actual_sig = b64url_decode(sig_b64)

        if not hmac.compare_digest(expected_sig, actual_sig):
            return None

        body_bytes = b64url_decode(p_b64)
        payload = json.loads(body_bytes.decode("utf-8"))
        if payload.get("iss") != "ehr-platform" or payload.get("aud") != "ehr-client":
            return None

        # Check token revocation
        jti = payload.get("jti")
        if not isinstance(jti, str) or not jti:
            return None
        if settings.USE_MOCK_DATA and is_token_revoked(jti):
            logger.warning(f"Rejected revoked access token JTI {jti}")
            return None

        # Check expiration
        exp = payload.get("exp")
        if isinstance(exp, bool) or not isinstance(exp, (int, float)):
            return None
        if datetime.now(timezone.utc).timestamp() >= exp:
            return None

        return payload
    except Exception as exc:
        logger.debug(f"JWT verification failure: {exc}")
        return None


async def get_current_user_optional(authorization: str | None = Header(None)) -> dict[str, Any] | None:
    if not authorization:
        return None
    if not authorization.startswith("Bearer "):
        if not settings.USE_MOCK_DATA:
            raise HTTPException(status_code=401, detail="Invalid Authorization header.")
        return None
    token = authorization.split("Bearer ", 1)[1].strip()
    user = verify_access_token(token)
    if not user or user.get("mfa_pending"):
        if not settings.USE_MOCK_DATA:
            raise HTTPException(status_code=401, detail="Invalid or expired access token.")
        return None
    return await _resolve_current_identity(user)


async def _resolve_current_identity(payload: dict[str, Any]) -> dict[str, Any]:
    if settings.USE_MOCK_DATA:
        return payload
    await ensure_token_active(payload)
    # Team authentication issues tokens through this module, so this import must be lazy.
    from services.team_service import TeamServiceError, resolve_session_identity

    try:
        return await resolve_session_identity({**payload, "sid": payload.get("sid", payload["jti"])})
    except ValueError as exc:
        raise HTTPException(status_code=401, detail="Account or partner membership is unavailable.") from exc
    except TeamServiceError as exc:
        logger.error("Unable to verify current account and partner membership.")
        raise HTTPException(status_code=503, detail="Authentication storage is unavailable.") from exc


async def ensure_token_active(payload: dict[str, Any]) -> None:
    if settings.USE_MOCK_DATA:
        return
    from services.team_service import TeamServiceError, is_session_token_revoked

    try:
        if await is_session_token_revoked(payload):
            raise HTTPException(status_code=401, detail="Session has been revoked.")
    except ValueError as exc:
        raise HTTPException(status_code=401, detail="Invalid session identifier.") from exc
    except TeamServiceError as exc:
        logger.error("Unable to verify session revocation.")
        raise HTTPException(status_code=503, detail="Authentication storage is unavailable.") from exc


async def get_current_user(authorization: str | None = Header(None)) -> dict[str, Any]:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or malformed Authorization header.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    token = authorization.split("Bearer ", 1)[1].strip()
    payload = verify_access_token(token)
    if not payload or payload.get("mfa_pending"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired access token.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return await _resolve_current_identity(payload)


async def require_admin_role(authorization: str | None = Header(None)) -> dict[str, Any]:
    user = await get_current_user(authorization)
    role = user.get("role")
    if role not in ("admin", "super_admin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrative privileges required for this resource.",
        )
    return user


def require_admin_hospital_scope(user: dict[str, Any], hospital_id: str | None) -> None:
    if not isinstance(hospital_id, str) or not hospital_id.strip():
        raise HTTPException(status_code=403, detail="A hospital must be specified.")
    if user.get("role") == "super_admin":
        return
    assigned = user.get("hospital_id")
    if (
        user.get("role") != "admin"
        or not isinstance(assigned, str)
        or not assigned.strip()
        or assigned.strip().lower() != hospital_id.strip().lower()
    ):
        raise HTTPException(status_code=403, detail="Admin is not assigned to this hospital.")


def require_permission(permission: str, *, allow_super_admin: bool = False):
    async def dependency(current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
        if allow_super_admin and current_user.get("role") == "super_admin":
            return current_user
        if settings.USE_MOCK_DATA and current_user.get("role") == "admin":
            return current_user
        permissions = current_user.get("permissions")
        if (
            not isinstance(current_user.get("hospital_id"), str)
            or not current_user["hospital_id"].strip()
            or not isinstance(permissions, list)
            or permission not in permissions
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Tenant permission '{permission}' is required.",
            )
        return current_user

    return dependency


async def require_super_admin_role(authorization: str | None = Header(None)) -> dict[str, Any]:
    user = await get_current_user(authorization)
    role = user.get("role")
    if role != "super_admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Super administrator privileges required for platform management.",
        )
    return user


async def require_patient_or_admin(
    target_patient_id: str,
    authorization: str | None = Header(None),
) -> dict[str, Any]:
    """
    HIPAA / PHI Isolation Wall:
    Guarantees that a user can only access their own patient records,
    or that the caller possesses doctor/admin privileges.
    """
    user = await get_current_user(authorization)
    role = user.get("role", "patient")

    if role in ("admin", "super_admin"):
        return user

    user_id = user.get("sub") or user.get("id") or user.get("email")
    if user_id != target_patient_id and user.get("email") != target_patient_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access Denied: You cannot view or modify another patient's Protected Health Information (PHI).",
        )
    return user


def scope_items_to_patient_or_admin(
    items: list[dict[str, Any]],
    user: dict[str, Any] | None,
    id_fields: tuple[str, ...] = ("patientId", "patientEmail", "user_email"),
    required_permission: str | None = None,
) -> list[dict[str, Any]]:
    """
    Scope records to the authenticated tenant and, for patients, their identity.
    Unauthenticated callers receive no records; super admins retain platform-wide access.
    """
    if not user:
        return []

    role = user.get("role")
    if role == "super_admin":
        return items
    if role not in ("admin", "staff", "patient"):
        raise HTTPException(status_code=403, detail="A valid user role is required.")

    user_hospital = user.get("hospital_id")
    if not isinstance(user_hospital, str) or not user_hospital.strip():
        raise HTTPException(status_code=403, detail="Partner tenant is not assigned.")
    target_hosp = user_hospital.strip().lower()
    filtered_items = [
        item
        for item in items
        if isinstance(item.get("hospitalId") or item.get("hospital_id"), str)
        and (item.get("hospitalId") or item.get("hospital_id")).strip().lower() == target_hosp
    ]

    if role == "admin":
        return filtered_items

    if role == "staff":
        permissions = user.get("permissions")
        if not required_permission or not isinstance(permissions, list) or required_permission not in permissions:
            raise HTTPException(status_code=403, detail="Tenant read permission is required.")
        return filtered_items

    patient_ids = {val for val in (user.get("sub"), user.get("id"), user.get("email")) if val}
    return [item for item in filtered_items if any(item.get(field) in patient_ids for field in id_fields)]
