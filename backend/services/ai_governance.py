"""Tenant AI entitlement checks."""

from typing import Any

from fastapi import HTTPException
from services.hospital_service import get_all_hospitals


def ai_governance_enabled(hospital: dict[str, Any]) -> bool:
    features = hospital.get("features")
    limits = hospital.get("featureLimits")
    return (
        hospital.get("isActive") is not False
        and isinstance(features, dict)
        and isinstance(limits, dict)
        and features.get("enableAIGovernance") is True
        and limits.get("enableAIGovernance") is True
    )


def require_tenant_ai_enabled(user: dict[str, Any]) -> None:
    tenant_id = user.get("hospital_id")
    if not isinstance(tenant_id, str) or not tenant_id.strip():
        raise HTTPException(status_code=403, detail="A verified partner assignment is required.")
    tenant = next(
        (hospital for hospital in get_all_hospitals()
         if str(hospital.get("id", "")).lower() == tenant_id.strip().lower()),
        None,
    )
    if tenant is None or tenant.get("isActive") is False or not ai_governance_enabled(tenant):
        raise HTTPException(status_code=403, detail="AI features are not enabled for this partner.")
