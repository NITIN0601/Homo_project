"""Private patient feedback endpoints scoped to the authenticated tenant."""

import uuid
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from core.dependencies import limiter
from core.security import get_current_user, require_admin_role
from schemas.feedback import FeedbackStatusUpdate, PatientFeedbackCreate
from services.feedback_service import (
    FeedbackStorageUnavailable,
    create_feedback,
    delete_feedback,
    list_feedback,
    update_feedback_status,
)
from services.hospital_service import get_hospital

router = APIRouter(tags=["Patient Feedback"])


def _tenant_id_for_patient(user: dict[str, Any]) -> str:
    if user.get("role") != "patient":
        raise HTTPException(status_code=403, detail="Only patient accounts may submit feedback.")
    patient_id = user.get("sub") or user.get("id")
    hospital_id = user.get("hospital_id")
    if not isinstance(patient_id, str) or not patient_id.strip():
        raise HTTPException(status_code=403, detail="Patient identity is missing.")
    if not isinstance(hospital_id, str) or not hospital_id.strip():
        raise HTTPException(status_code=403, detail="Patient tenant assignment is missing.")
    return hospital_id.strip().lower()


def _tenant_id_for_admin(user: dict[str, Any], requested_id: str | None) -> str:
    if user.get("role") == "super_admin":
        if not requested_id or not requested_id.strip():
            raise HTTPException(status_code=422, detail="hospital_id is required for platform administrators.")
        return requested_id.strip().lower()
    assigned_id = user.get("hospital_id")
    if not isinstance(assigned_id, str) or not assigned_id.strip():
        raise HTTPException(status_code=403, detail="Hospital assignment is missing.")
    assigned_id = assigned_id.strip().lower()
    if requested_id and requested_id.strip().lower() != assigned_id:
        raise HTTPException(status_code=403, detail="Feedback belongs to another hospital.")
    return assigned_id


def _active_hospital(hospital_id: str) -> dict[str, Any]:
    try:
        return get_hospital(hospital_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="Hospital not found.") from exc


def _feedback_response(record: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": record["id"],
        "patientId": record["patient_id"],
        "patientName": record["patient_name"],
        "rating": record["rating"],
        "status": record["status"],
        "topic": record["topic"],
        "comments": record["comments"],
        "recoveryStatus": record.get("recovery_status"),
        "submittedAt": record["submitted_at"],
    }


@router.post("/feedback", status_code=201)
@limiter.limit("10/minute")
async def submit_patient_feedback(
    request: Request,
    payload: PatientFeedbackCreate,
    user: dict[str, Any] = Depends(get_current_user),
):
    hospital_id = _tenant_id_for_patient(user)
    hospital = _active_hospital(hospital_id)
    if not hospital.get("features", {}).get("enableFollowupFeedback", True):
        raise HTTPException(status_code=403, detail="Patient feedback is disabled for this tenant.")

    patient_id = user.get("sub") or user.get("id")
    patient_name = user.get("name")
    if not isinstance(patient_name, str) or not patient_name.strip():
        raise HTTPException(status_code=403, detail="Patient profile name is missing.")
    record = {
        "id": str(uuid.uuid4()),
        "hospital_id": hospital_id,
        "patient_id": patient_id,
        "patient_name": patient_name.strip(),
        "rating": payload.rating,
        "topic": payload.topic.strip(),
        "comments": payload.comments.strip(),
        "recovery_status": payload.recovery_status.strip() if payload.recovery_status else None,
        "status": "pending",
        "submitted_at": datetime.now(timezone.utc).isoformat(),
    }
    try:
        saved = await create_feedback(record)
    except FeedbackStorageUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return _feedback_response(saved)


@router.get("/feedback")
async def get_tenant_feedback(
    hospital_id: str | None = Query(default=None),
    user: dict[str, Any] = Depends(require_admin_role),
):
    tenant_id = _tenant_id_for_admin(user, hospital_id)
    _active_hospital(tenant_id)
    try:
        records = await list_feedback(tenant_id)
    except FeedbackStorageUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return [_feedback_response(record) for record in records]


@router.patch("/feedback/{feedback_id}")
async def moderate_tenant_feedback(
    feedback_id: str,
    payload: FeedbackStatusUpdate,
    hospital_id: str | None = Query(default=None),
    user: dict[str, Any] = Depends(require_admin_role),
):
    tenant_id = _tenant_id_for_admin(user, hospital_id)
    _active_hospital(tenant_id)
    try:
        record = await update_feedback_status(tenant_id, feedback_id, payload.status)
    except FeedbackStorageUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if record is None:
        raise HTTPException(status_code=404, detail="Feedback not found.")
    return _feedback_response(record)


@router.delete("/feedback/{feedback_id}")
async def remove_tenant_feedback(
    feedback_id: str,
    hospital_id: str | None = Query(default=None),
    user: dict[str, Any] = Depends(require_admin_role),
):
    tenant_id = _tenant_id_for_admin(user, hospital_id)
    _active_hospital(tenant_id)
    try:
        deleted = await delete_feedback(tenant_id, feedback_id)
    except FeedbackStorageUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if not deleted:
        raise HTTPException(status_code=404, detail="Feedback not found.")
    return {"status": "deleted"}
