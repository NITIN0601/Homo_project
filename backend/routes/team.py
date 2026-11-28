"""Tenant-scoped role, membership, and invitation administration."""

import logging
from datetime import datetime, timezone
from typing import Any

from core.config import settings
from core.dependencies import limiter
from core.security import require_permission
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from schemas.team import CreateTenantRoleRequest
from services.team_service import (
    SUPPORTED_PERMISSIONS,
    TeamServiceError,
    create_role,
    create_invitation,
    list_invitations,
    list_members,
    list_roles,
    revoke_invitation,
)
from services.notification_service import send_user_invite_notification

logger = logging.getLogger("tenant_team")
router = APIRouter(prefix="/team", tags=["Tenant Team"])


def _tenant_id(user: dict[str, Any], requested: str | None) -> str:
    if user.get("role") == "super_admin":
        if not requested:
            raise HTTPException(status_code=422, detail="A partner ID is required.")
        return requested

    assigned = user.get("hospital_id")
    if not isinstance(assigned, str) or not assigned.strip():
        raise HTTPException(status_code=403, detail="Partner tenant is not assigned.")
    if requested and requested != assigned:
        raise HTTPException(status_code=403, detail="Access to another partner tenant is forbidden.")
    return assigned


def _service_unavailable() -> HTTPException:
    logger.exception("Tenant team database operation failed.")
    return HTTPException(status_code=503, detail="Tenant team storage is unavailable.")


@router.get("/permissions")
async def get_role_permissions(
    user: dict[str, Any] = Depends(require_permission("team.read", allow_super_admin=True)),
):
    return {"permissions": sorted(SUPPORTED_PERMISSIONS)}


@router.get("/roles")
async def get_tenant_roles(
    hospital_id: str | None = Query(None),
    user: dict[str, Any] = Depends(require_permission("team.read", allow_super_admin=True)),
):
    tenant_id = _tenant_id(user, hospital_id)
    try:
        return {"roles": await list_roles(tenant_id)}
    except TeamServiceError:
        raise _service_unavailable()


@router.post("/roles", status_code=201)
async def create_tenant_role(
    payload: CreateTenantRoleRequest,
    hospital_id: str | None = Query(None),
    user: dict[str, Any] = Depends(require_permission("roles.manage", allow_super_admin=True)),
):
    tenant_id = _tenant_id(user, hospital_id)
    try:
        role = await create_role(
            tenant_id,
            payload.name,
            payload.permissions,
            str(user.get("id") or user.get("sub") or user.get("email") or ""),
        )
        return {"role": role}
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except TeamServiceError:
        raise _service_unavailable()


@router.get("/members")
async def get_tenant_members(
    hospital_id: str | None = Query(None),
    user: dict[str, Any] = Depends(require_permission("team.read", allow_super_admin=True)),
):
    tenant_id = _tenant_id(user, hospital_id)
    try:
        return {"members": await list_members(tenant_id)}
    except TeamServiceError:
        raise _service_unavailable()


@router.get("/invitations")
async def get_tenant_invitations(
    hospital_id: str | None = Query(None),
    user: dict[str, Any] = Depends(require_permission("team.read", allow_super_admin=True)),
):
    tenant_id = _tenant_id(user, hospital_id)
    try:
        return {"invitations": await list_invitations(tenant_id)}
    except TeamServiceError:
        raise _service_unavailable()


@router.post("/invitations/{invitation_id}/resend")
@limiter.limit(settings.RATE_LIMIT_AUTH)
async def resend_tenant_invitation(
    invitation_id: str,
    request: Request,
    hospital_id: str | None = Query(None),
    user: dict[str, Any] = Depends(require_permission("team.manage", allow_super_admin=True)),
):
    tenant_id = _tenant_id(user, hospital_id)
    try:
        invitations = await list_invitations(tenant_id)
        previous = next((item for item in invitations if item.get("id") == invitation_id), None)
        if not previous or previous.get("accepted_at") or previous.get("revoked_at"):
            raise HTTPException(status_code=404, detail="Active invitation not found.")
        expires_at = datetime.fromisoformat(str(previous["expires_at"]).replace("Z", "+00:00"))
        if expires_at <= datetime.now(timezone.utc):
            raise HTTPException(status_code=409, detail="Invitation has expired; create a new invitation instead.")

        replacement, token = await create_invitation(
            hospital_id=tenant_id,
            role_id=previous["role_id"],
            email=previous["email"],
            name=previous["name"],
            phone=previous.get("phone"),
            created_by=str(user.get("id") or user.get("sub") or user.get("email") or ""),
        )
        invite_url = f"{settings.FRONTEND_URL}/join?token={token}"
        delivery = await send_user_invite_notification(
            email=previous["email"],
            name=previous["name"],
            role=replacement.get("role_key", "staff"),
            hospital_id=tenant_id,
            invite_url=invite_url,
            phone=previous.get("phone"),
            send_email=True,
            send_sms=False,
        )
        email_status = (delivery.get("email") or {}).get("status")
        if email_status not in {"sent", "mock_delivered"}:
            await revoke_invitation(tenant_id, replacement["id"])
            raise HTTPException(
                status_code=502,
                detail="Replacement invitation delivery failed; the original invitation remains active.",
            )
        await revoke_invitation(tenant_id, invitation_id)
        return {
            "status": "success",
            "message": "A replacement invitation was delivered; the previous link has been revoked.",
            "delivery": delivery,
        }
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except TeamServiceError:
        raise _service_unavailable()
