"""
Clinical Records & AI Scribe Route Handlers.
Handles patient EHR records, audio consultation streaming with HMAC watermarking,
anti-spam duplicate hash checks, and Gemini multi-LLM classical homeopathy parsing.
"""

import json
import logging
from typing import Any

from core.audit import record_clinical_audit_event
from core.config import settings
from core.dependencies import limiter
from core.security import (
    get_current_user,
    require_permission,
    verify_access_token,
)
from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    Header,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
    status,
)
from schemas.clinical import (
    AIProviderCatalog,
    FileHashRequest,
    JevRepertorizeRequest,
    PatientRecordCreate,
    TextParseRequest,
    TypeSafeJevClassifyRequest,
)
from services.ai_provider_catalog import get_ai_provider_catalog
from services.data_store import (
    get_all_visit_summaries,
    get_patient_medical_file,
    get_patient_prescribed_remedies,
    save_visit_summary,
)
from services.llm_scribe import parse_clinical_text_to_case_analysis
from services.ai_governance import require_tenant_ai_enabled
from services.supabase_service import (
    check_and_insert_file_hash,
    fetch_patient_records,
    insert_patient_record,
)
from services.typesafe_jev_service import classify_clinical_state_with_jev

logger = logging.getLogger("clinical_records")

logger = logging.getLogger("clinical_records_routes")

router = APIRouter(tags=["Clinical Records & AI Scribe"])


async def reject_client_ai_credentials(request: Request) -> None:
    content_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    if content_type != "application/json" and not (
        content_type.startswith("application/") and content_type.endswith("+json")
    ):
        raise HTTPException(status_code=415, detail="A JSON request is required.")
    try:
        payload = await request.json()
    except (json.JSONDecodeError, UnicodeDecodeError):
        return
    credential_fields = {"api_key", "apiKey", "llm_api_key", "llmApiKey", "provider_api_key", "providerApiKey"}
    pending = [payload]
    while pending:
        value = pending.pop()
        if isinstance(value, dict):
            if credential_fields.intersection(value):
                raise HTTPException(status_code=400, detail="Client-supplied AI credentials are not supported.")
            pending.extend(value.values())
        elif isinstance(value, list):
            pending.extend(value)


@router.get("/ai/providers", response_model=AIProviderCatalog, summary="List planned clinical AI providers")
async def list_ai_providers(
    response: Response,
    user: dict[str, Any] = Depends(require_permission("clinical.records.manage")),
) -> AIProviderCatalog:
    response.headers["Cache-Control"] = "no-store"
    return get_ai_provider_catalog()


@router.post(
    "/ai/parse-homeopathy",
    summary="Universal AI Parsing: Map raw text/dictation into Classical Homeopathy JSON",
)
async def parse_text_to_homeopathy(
    req: TextParseRequest,
    user: dict[str, Any] = Depends(require_permission("clinical.records.manage")),
    _credentials: None = Depends(reject_client_ai_credentials),
):
    require_tenant_ai_enabled(user)
    if not settings.USE_MOCK_DATA:
        raise HTTPException(
            status_code=503,
            detail="Clinical AI is disabled until tenant consent and provider approval are configured.",
        )
    try:
        case_dict = await parse_clinical_text_to_case_analysis(
            text="",
            provider="demo",
        )
        return {
            "status": "simulated",
            "provenance": "synthetic_demo",
            "clinical_use": "not_for_care",
            "homeopathic_analysis": case_dict,
        }
    except Exception:
        logger.error("Clinical demo parsing failed.")
        raise HTTPException(
            status_code=500,
            detail="Clinical demo parsing failed.",
        )


@router.post(
    "/upload/check-file-hash",
    summary="Verify cryptographic hash of image/camera snapshot to block duplicate uploads",
)
async def verify_and_register_hash(
    req: FileHashRequest,
    user: dict[str, Any] = Depends(require_permission("clinical.records.manage")),
):
    try:
        result = await check_and_insert_file_hash(
            file_hash=req.file_hash,
            file_name=req.file_name,
            file_size_bytes=req.file_size_bytes,
            uploaded_by=str(user.get("sub") or user.get("id") or "staff"),
        )
    except ValueError as exc:
        if "DUPLICATE_HASH" in str(exc):
            raise HTTPException(status_code=409, detail="This file has already been registered.")
        raise HTTPException(status_code=400, detail="File hash registration was rejected.")
    return {
        "status": "success",
        "allowed": True,
        "message": "File is unique. Upload authorized.",
        "record_id": result["id"],
        "hash": req.file_hash,
    }


@router.post(
    "/patient-records",
    summary="Create full patient record in Supabase (with on-prem fallback)",
)
async def create_patient_record(
    payload: PatientRecordCreate,
    user: dict[str, Any] = Depends(require_permission("clinical.records.manage")),
):
    if not settings.USE_MOCK_DATA:
        raise HTTPException(status_code=503, detail="Clinical records require verified patient and hospital assignment.")
    try:
        analysis_dict = payload.homeopathic_analysis.model_dump()
        result = await insert_patient_record(
            patient_name=payload.patient_name,
            homeopathic_analysis=analysis_dict,
            visiting_date=payload.visiting_date,
            local_audio_path=payload.local_audio_path,
            prescription_image_path=payload.prescription_image_path,
        )
        return {
            "status": "simulated" if result.get("storage") == "synthetic_demo" else "success",
            "provenance": "synthetic_demo" if result.get("storage") == "synthetic_demo" else "persisted",
            "record_id": result["id"],
            "storage": result.get("storage"),
        }
    except RuntimeError:
        logger.error("Patient record was not durably stored.")
        raise HTTPException(status_code=503, detail="Clinical storage is unavailable; no record was committed.")
    except Exception:
        logger.error("Failed to insert patient record.")
        raise HTTPException(status_code=500, detail="Clinical record creation failed.")


@router.get(
    "/patient-records",
    summary="Query patient records (supports restricted mobile view vs admin full view)",
)
async def get_patient_records(
    view: str = Query("mobile", description="mobile (text-only, no file paths) or admin (full paths)"),
    authorization: str | None = Header(None),
):
    if not settings.USE_MOCK_DATA:
        raise HTTPException(status_code=503, detail="Clinical records require verified patient and hospital assignment.")
    is_mobile = view.lower() == "mobile"
    user = None
    if authorization:
        parts = authorization.split()
        if len(parts) != 2 or parts[0].lower() != "bearer":
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid Authorization header format. Expected 'Bearer <token>'.",
                headers={"WWW-Authenticate": "Bearer"},
            )
        user = verify_access_token(parts[1])
        if user and user.get("mfa_pending"):
            user = None
        if user and user.get("role") == "super_admin":
            raise HTTPException(status_code=403, detail="Clinical access is restricted to hospital staff.")

    if not is_mobile:
        if not authorization:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Missing Authorization header. Admin privileges required.",
                headers={"WWW-Authenticate": "Bearer"},
            )
        if not user:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid or expired authentication token.",
                headers={"WWW-Authenticate": "Bearer"},
            )
        if user.get("role") not in ("admin", "super_admin") and "clinical.records.read" not in user.get("permissions", []):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Clinical record read permission is required.")
    else:
        # Strict HIPAA guard: Unauthenticated PHI queries are strictly prohibited across all environments
        if not user:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication required to access patient clinical records.",
                headers={"WWW-Authenticate": "Bearer"},
            )

    role = user.get("role")
    if role == "patient":
        patient_id = user.get("sub") or user.get("id")
        if not isinstance(patient_id, str) or not patient_id.strip():
            raise HTTPException(status_code=403, detail="Patient identity is missing.")
        if not is_mobile:
            raise HTTPException(status_code=403, detail="Patients may only access their own mobile record view.")
    elif role in ("admin", "staff") and (
        role == "admin" or "clinical.records.read" in user.get("permissions", [])
    ):
        hospital_id = user.get("hospital_id")
        if not isinstance(hospital_id, str) or not hospital_id.strip():
            raise HTTPException(status_code=403, detail="Hospital access is not assigned.")
    else:
        raise HTTPException(status_code=403, detail="Clinical access is restricted to patients and hospital staff.")

    try:
        records = await fetch_patient_records(is_mobile_view=is_mobile)
        if role == "patient":
            records = [
                r
                for r in records
                if (r.get("patient_id") or r.get("patientId")) == patient_id
            ]
        else:
            target_hospital = hospital_id.strip().lower()
            records = [
                r
                for r in records
                if isinstance(r.get("hospital_id") or r.get("hospitalId"), str)
                and (r.get("hospital_id") or r.get("hospitalId")).strip().lower() == target_hospital
            ]
        return {
            "status": "success",
            "view": "mobile_patient_view" if is_mobile else "patient_records_full",
            "count": len(records),
            "records": records,
        }
    except HTTPException:
        raise
    except RuntimeError:
        raise HTTPException(status_code=503, detail="Clinical record storage is unavailable.")
    except Exception:
        logger.error("Failed querying patient records.")
        raise HTTPException(status_code=500, detail="Failed retrieving patient records.")


@router.post(
    "/ai/upload-and-parse-audio",
    summary="Direct multi-part consultation audio upload with streaming watermark & AI analysis",
)
@limiter.limit("10/minute")
async def process_consultation(
    request: Request,
    file: UploadFile = File(...),
    patient_name: str = Form(...),
    doctor_notes: str | None = Form(None),
    provider: str = Form("gemini"),
    model: str | None = Form(None),
    user: dict[str, Any] = Depends(require_permission("clinical.records.manage")),
):
    raise HTTPException(
        status_code=503,
        detail="Clinical audio processing is unavailable until secure media storage and approved transcription are configured.",
    )


@router.get("/recordings/{interaction_id}/verify-watermark")
async def verify_watermark_endpoint(
    interaction_id: str,
    user: dict[str, Any] = Depends(require_permission("clinical.records.read")),
):
    raise HTTPException(status_code=503, detail="Recording access is unavailable until ownership controls are configured.")


@router.get("/recordings/{interaction_id}")
async def fetch_recording(
    interaction_id: str,
    user: dict[str, Any] = Depends(require_permission("clinical.records.read")),
):
    raise HTTPException(status_code=503, detail="Recording access is unavailable until ownership controls are configured.")


@router.delete("/recordings/{interaction_id}")
async def delete_recording_endpoint(
    interaction_id: str,
    user: dict[str, Any] = Depends(require_permission("clinical.records.manage")),
):
    raise HTTPException(status_code=503, detail="Recording access is unavailable until ownership controls are configured.")


def check_phi_access_permission(
    target_patient_id: str,
    authorization: str | None,
    required_permission: str = "clinical.records.read",
) -> dict[str, Any]:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing or malformed Authorization header.",
                            headers={"WWW-Authenticate": "Bearer"})
    token = authorization.split("Bearer ", 1)[1].strip()
    payload = verify_access_token(token)
    if not payload or payload.get("mfa_pending"):
        raise HTTPException(status_code=401, detail="Invalid or expired access token.",
                            headers={"WWW-Authenticate": "Bearer"})
    role = payload.get("role")
    if role in ("admin", "staff"):
        permissions = payload.get("permissions")
        if role == "staff" and (
            not isinstance(permissions, list) or required_permission not in permissions
        ):
            raise HTTPException(status_code=403, detail=f"Tenant permission '{required_permission}' is required.")
        hospital_id = payload.get("hospital_id")
        if not isinstance(hospital_id, str) or not hospital_id.strip():
            raise HTTPException(status_code=403, detail="Hospital access is not assigned.")
        if not settings.USE_MOCK_DATA:
            raise HTTPException(status_code=503, detail="Staff access requires verified patient and hospital assignment.")
        patient_record = get_patient_medical_file(target_patient_id)
        if not isinstance(patient_record, dict):
            raise HTTPException(status_code=404, detail="Patient record not found.")
        patient_hospital = patient_record.get("hospitalId") or patient_record.get("hospital_id")
        if not isinstance(patient_hospital, str) or patient_hospital.strip().lower() != hospital_id.strip().lower():
            raise HTTPException(status_code=403, detail="Patient is not assigned to this hospital.")
        return payload
    user_id = payload.get("sub") or payload.get("id")
    if role != "patient" or not isinstance(user_id, str) or user_id != target_patient_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access Denied: You cannot view or modify another patient's Protected Health Information (PHI).",
        )
    if not settings.USE_MOCK_DATA:
        raise HTTPException(
            status_code=503,
            detail="Patient timelines require durable patient-to-partner clinical storage.",
        )
    return payload


@router.get("/visit-summaries", summary="List patient clinical visit files")
async def list_visit_summaries_endpoint(
    user: dict[str, Any] = Depends(get_current_user),
):
    if not settings.USE_MOCK_DATA:
        raise HTTPException(
            status_code=503,
            detail="Visit summaries require durable patient-to-partner clinical storage.",
        )
    role = user.get("role")
    if role == "patient":
        uid = user.get("sub") or user.get("id") or user.get("email")
        if not isinstance(uid, str) or not uid:
            raise HTTPException(status_code=403, detail="Patient identity is missing.")
        all_summaries = get_all_visit_summaries()
        return {uid: all_summaries[uid]} if uid in all_summaries else {}
    hospital_id = user.get("hospital_id")
    if role not in ("admin", "staff") or not isinstance(hospital_id, str) or not hospital_id.strip():
        raise HTTPException(status_code=403, detail="Hospital access is not assigned.")
    if role == "staff" and "clinical.records.read" not in user.get("permissions", []):
        raise HTTPException(status_code=403, detail="Clinical record read permission is required.")
    target_hosp = hospital_id.strip().lower()
    return {
        key: value
        for key, value in get_all_visit_summaries().items()
        if isinstance(value, dict)
        and isinstance(value.get("hospitalId") or value.get("hospital_id"), str)
        and (value.get("hospitalId") or value.get("hospital_id")).strip().lower() == target_hosp
    }


@router.post("/visit-summaries", summary="Add patient consultation visit summary")
async def add_visit_summary_endpoint(payload: dict[str, Any], authorization: str | None = Header(None)):
    patient_id = payload.get("patientId")
    if not patient_id:
        raise HTTPException(status_code=400, detail="Missing patientId")
    user = check_phi_access_permission(patient_id, authorization, "clinical.records.manage")
    if user.get("role") not in ("admin", "staff"):
        raise HTTPException(status_code=403, detail="Clinical record management permission is required.")
    actor_id = user.get("sub") or user.get("id")
    if not isinstance(actor_id, str) or not actor_id:
        raise HTTPException(status_code=403, detail="Authenticated staff identity is missing.")
    saved = save_visit_summary(patient_id, payload)

    record_clinical_audit_event(
        action="VISIT_SUMMARY_RECORDED",
        resource_type="visit_summary",
        resource_id=patient_id,
        actor=actor_id,
    )

    followup_dispatch = {
        "status": "disabled",
        "reason": "Notification delivery is unavailable until an approved tenant-specific provider is configured.",
    }

    return {
        "status": "success",
        "record": saved,
        "followup_dispatch": followup_dispatch,
    }


@router.get("/patients/{patient_id}/visits", summary="Fetch patient medical timeline")
async def get_patient_visits_endpoint(
    patient_id: str,
    authorization: str | None = Header(None),
):
    check_phi_access_permission(patient_id, authorization)
    med_file = get_patient_medical_file(patient_id)
    if not med_file:
        raise HTTPException(status_code=404, detail=f"No clinical file found for patient {patient_id}")
    return med_file


@router.get("/remedies/prescribed/{patient_id}", summary="Fetch prescribed homeopathic remedies")
async def get_prescribed_remedies_endpoint(
    patient_id: str,
    authorization: str | None = Header(None),
):
    check_phi_access_permission(patient_id, authorization)
    return get_patient_prescribed_remedies(patient_id)


@router.post("/patients/{patient_id}/upload-prescription", summary="Upload prescription file & auto-parse with OCR")
async def upload_prescription_endpoint(
    patient_id: str,
    file: UploadFile | None = File(None),
    authorization: str | None = Header(None),
):
    check_phi_access_permission(patient_id, authorization, "clinical.records.manage")
    raise HTTPException(
        status_code=503,
        detail="Prescription OCR is not implemented; no clinical record was created.",
    )


@router.post("/ai/jev-classify", summary="TypeSafe AI Jev Model (langchain-typesafe) Classifier")
async def jev_classify_endpoint(
    req: TypeSafeJevClassifyRequest,
    user: dict[str, Any] = Depends(require_permission("clinical.records.manage")),
):
    """
    Evaluates clinical state using TypeSafe AI's Jev Model via TypeSafeClassifier.
    Returns typed answers, calibrated probabilities, and categorical distributions.
    """
    require_tenant_ai_enabled(user)
    if not settings.USE_MOCK_DATA:
        raise HTTPException(status_code=503, detail="Clinical classification is unavailable pending clinical validation.")
    result = classify_clinical_state_with_jev(req.state, req.custom_questions)
    return {
        **result,
        "status": "simulated",
        "provenance": "synthetic_demo",
        "clinical_use": "not_for_care",
    }


@router.post("/ai/jev-repertorize", summary="TypeSafe AI Jev Model Clinical Repertorization & Triage")
async def jev_repertorize_endpoint(
    req: JevRepertorizeRequest,
    user: dict[str, Any] = Depends(require_permission("clinical.records.manage")),
):
    """
    Evaluates clinical symptoms and state through TypeSafe AI's Jev decision model.
    """
    require_tenant_ai_enabled(user)
    if not settings.USE_MOCK_DATA:
        raise HTTPException(status_code=503, detail="Clinical classification is unavailable pending clinical validation.")
    if req.state:
        state_text = req.state
    elif req.symptoms:
        state_text = "; ".join(f"{s.name} (intensity {s.intensity})" for s in req.symptoms)
    else:
        state_text = "General homeopathic constitutional consultation evaluation"

    jev_eval = classify_clinical_state_with_jev(state_text)
    results = jev_eval["results"]
    return {
        "status": "simulated",
        "provenance": "synthetic_demo",
        "clinical_use": "not_for_care",
        "model": "TypeSafe AI Jev Model (langchain-typesafe)",
        "engine": "TypeSafeClassifier",
        "state_evaluated": state_text,
        "classification": results,
        "triage_summary": {
            "emergency": results.get("is_emergency", {}).get("value", False),
            "emergency_probability": results.get("is_emergency", {}).get("probability", 0.0),
            "recommended_modality": results.get("consultation_modality", {}).get("choice", "in_person"),
            "severity_index": results.get("severity_index", {}).get("score", 4.0),
            "dominant_miasm": results.get("primary_miasm", {}).get("choice", "psoric"),
        },
    }


@router.post("/prescriptions/upload", summary="Prescription upload (documented schema alias)")
async def upload_prescription_alias_endpoint(
    file: UploadFile | None = File(None),
    authorization: str | None = Header(None),
):
    """Authenticated alias endpoint resolving the authenticated patient's EHR."""
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required to upload prescriptions.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    token = authorization.split("Bearer ", 1)[1].strip()
    user = verify_access_token(token)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired session token.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    patient_id = user.get("sub") or user.get("id") or user.get("email") or "patient"
    return await upload_prescription_endpoint(patient_id=patient_id, file=file, authorization=authorization)
