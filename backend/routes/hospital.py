"""
Hospital & Doctor Metadata Route Handlers.
Enables multi-tenant hospital resolution, doctor roster queries, and branding retrieval.
"""

import json
from datetime import datetime, timezone

from core.config import settings
from core.currency_utils import currency_catalog, resolve_facility_currency
from core.google_review_links import validate_google_review_url
from core.llm_config import HospitalLLMSchema, validate_llm_configuration
from core.security import require_admin_role, require_super_admin_role
from core.tenant_domains import normalize_tenant_domain, validate_tenant_host_availability
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response
from holiday_utils import normalize_holiday_calendar
from schemas.hospital import (
    AdminCustomizationPolicyRequest,
    DoctorAvailabilitySchema,
    DoctorCreateRequest,
    HospitalCreateRequest,
    HospitalFeaturesUpdateRequest,
    HolidayCalendarSchema,
    HospitalOnboardRequest,
)
from services.doctor_service import (
    create_doctor,
    delete_doctor,
    get_doctor,
    list_doctors,
    save_doctor,
    validate_doctor_hospital_assignment,
)
from services.ai_governance import ai_governance_enabled
from services.hospital_service import (
    create_hospital,
    delete_hospital,
    get_all_hospitals,
    get_hospital,
    list_hospitals,
    resolve_hospital,
    save_hospital,
    update_hospital_customization,
)
from services.onboarding_service import onboard
from services.scheduling_service import validate_doctor_schedule
from services.social_media_service import public_social_config

router = APIRouter(tags=["Hospital & Doctor Multi-Tenancy"])


async def validate_llm_request(request: Request, user: dict = Depends(require_super_admin_role)) -> None:
    try:
        payload = await request.json()
    except (json.JSONDecodeError, UnicodeDecodeError):
        return
    if isinstance(payload, dict):
        try:
            validate_llm_configuration(payload)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc


CUSTOMIZATION_SECTIONS = {
    "hospital": {"name", "shortName", "facilityType", "tagline", "contact", "legal"},
    "doctor": {"doctor"},
    "branding": {"branding"},
}
CUSTOMIZABLE_FEATURES = {
    "enableECommerce", "enableVoiceStudio", "enablePrescriptionScan", "enableOnlinePayments",
    "enableTelemedicine", "enableCustomerPayments", "enableRawCaseJson", "enableGoogleReviews",
    "displayDoctorDetails", "enablePatientMedicalRecords", "enableBillingHistory",
    "enableFollowupFeedback", "enableAgastyaBot", "enablePatientProfileEdit",
    "allowDoctorCustomBio", "allowDoctorSpecialties", "allowDoctorDirectContact",
    "allowInvoiceCurrencyOverride",
}
SUPER_ADMIN_ONLY_FEATURES = {"enableAIGovernance"}

PUBLIC_FIELDS = {
    "hospital": {
        "id", "slug", "isActive", "domain", "subdomains", "name", "facilityType", "shortName",
        "tagline", "specialties", "currency", "currencySymbol", "currencyOverride", "locale", "updatedAt",
    },
    "contact": {"phone", "phoneDisplay", "email", "emergencyPhone", "mapsUrl", "googlePlaceId", "googleReviewUrl"},
    "address": {"street", "city", "state", "pincode", "country"},
    "branding": {
        "primaryColor", "primaryDarkColor", "accentColor", "neutralBg", "cardRadius", "buttonRadius",
        "fontSans", "logoUrl", "bannerUrl", "aboutDocText", "aboutHospitalText",
    },
    "doctor": {
        "id", "name", "title", "regNo", "experienceYears", "qualifications", "aboutText", "bio",
        "specialties", "avatarUrl", "phone", "email", "consultationFee", "calendarId", "isActive", "isPrimary",
    },
    "availability": {"timezone", "days", "morningHours", "eveningHours", "consultationFee", "telemedicineOnly"},
    "schedule": {"appointmentOnlyDays", "walkinDays", "offDays", "holidays"},
    "sharingPreferences": {"shareBio", "shareSpecialties", "shareQualifications", "shareDirectPhone", "shareDirectEmail"},
    "hours": {
        "timezone", "morningDisplay", "morningStart", "morningEnd", "eveningDisplay", "eveningStart",
        "eveningEnd", "availableDays", "sundayPolicy", "consultationSlotMinutes", "walkinAllowed",
        "walkinDaysSummary", "appointmentDaysSummary", "emergencyNotice",
    },
    "legal": {"termsConditionsText", "privacyPolicyText", "emergencyNotice", "lastUpdated"},
    "adminCustomization": {"enabled", "sections", "features"},
    "whatsapp": {"enabled", "displayNumber", "customGreeting", "chatUrl"},
    "instagram": {"enabled", "handle", "profileUrl", "autoReplyEnabled", "directBookingEnabled"},
    "facebook": {"enabled", "pageUrl"},
    "youtube": {"enabled", "channelUrl", "channelName"},
    "linkedin": {"enabled", "companyUrl", "companyName"},
}


def _public_fields(value: object, section: str) -> dict:
    if not isinstance(value, dict):
        return {}
    return {key: value[key] for key in PUBLIC_FIELDS[section] if key in value}


def _public_doctor(value: object) -> dict:
    result = _public_fields(value, "doctor")
    if isinstance(value, dict):
        if isinstance(value.get("availability"), dict):
            availability = _public_fields(value["availability"], "availability")
            if isinstance(value["availability"].get("schedule"), dict):
                availability["schedule"] = _public_fields(value["availability"]["schedule"], "schedule")
            result["availability"] = availability
        if isinstance(value.get("sharingPreferences"), dict):
            result["sharingPreferences"] = _public_fields(value["sharingPreferences"], "sharingPreferences")
    return result


def _public_hospital(hospital: dict) -> dict:
    result = _public_fields(hospital, "hospital")
    result["holidayCalendar"] = normalize_holiday_calendar(hospital.get("holidayCalendar"))
    for section in ("branding", "hours", "legal", "adminCustomization"):
        if isinstance(hospital.get(section), dict):
            result[section] = _public_fields(hospital[section], section)
    if isinstance(hospital.get("contact"), dict):
        result["contact"] = _public_fields(hospital["contact"], "contact")
        if isinstance(hospital["contact"].get("address"), dict):
            result["contact"]["address"] = _public_fields(hospital["contact"]["address"], "address")
    for section in ("features", "featureLimits"):
        if isinstance(hospital.get(section), dict):
            result[section] = {key: value for key, value in hospital[section].items() if isinstance(value, bool)}
    if isinstance(hospital.get("doctor"), dict):
        result["doctor"] = _public_doctor(hospital["doctor"])
    doctors = list_doctors(str(hospital["id"]))
    result["doctors"] = [_public_doctor(doctor) for doctor in doctors]
    if doctors:
        primary = next((doctor for doctor in doctors if doctor.get("isPrimary")), doctors[0])
        result["doctor"] = _public_doctor(primary)
    if isinstance(hospital.get("socialMedia"), dict):
        result["socialMedia"] = public_social_config(hospital["socialMedia"])
    return result


def _exact_hospital(hospital_id: str) -> dict:
    target = hospital_id.strip().lower()
    hospital = next((h for h in get_all_hospitals() if str(h.get("id", "")).lower() == target), None)
    if not hospital:
        raise HTTPException(status_code=404, detail="Hospital not found.")
    return hospital


def _require_customization_scope(user: dict, hospital: dict) -> None:
    _require_hospital_scope(user, str(hospital["id"]))
    if user.get("role") != "super_admin" and not hospital.get("adminCustomization", {}).get("enabled", False):
        raise HTTPException(status_code=403, detail="Admin customization is disabled.")


def _require_hospital_scope(user: dict, hospital_id: str) -> None:
    if user.get("role") == "super_admin":
        return
    assigned = user.get("hospital_id")
    if not isinstance(assigned, str) or not hospital_id.strip() or assigned.strip().lower() != hospital_id.strip().lower():
        raise HTTPException(status_code=403, detail="Admin is not assigned to this hospital.")


def _validate_customization_policy(policy: AdminCustomizationPolicyRequest) -> None:
    if set(policy.sections) - CUSTOMIZATION_SECTIONS.keys() or set(policy.features) - CUSTOMIZABLE_FEATURES:
        raise HTTPException(status_code=422, detail="Unknown customization section or feature.")


@router.get("/currency-options", summary="List country and currency metadata")
def list_currency_options():
    return currency_catalog()


@router.put("/super-admin/hospitals/{hospital_id}/customization-policy")
async def update_customization_policy(
    hospital_id: str,
    req: AdminCustomizationPolicyRequest,
    user: dict = Depends(require_super_admin_role),
):
    hospital = _exact_hospital(hospital_id)
    _validate_customization_policy(req)
    hospital["adminCustomization"] = req.model_dump()
    hospital["updatedAt"] = datetime.now(timezone.utc).isoformat()
    save_hospital(hospital)
    return {"status": "success", "hospital_id": hospital_id, "adminCustomization": hospital["adminCustomization"]}


@router.post("/onboard", summary="Unified Onboarding Endpoint (Hospital, Doctor, or Patient)")
async def unified_onboard_endpoint(
    payload: dict,
    target: str = Query(..., description="Target entity: 'hospital', 'doctor', or 'patient'"),
    user: dict = Depends(require_admin_role),
):
    """
    Unified Onboarding Microservice endpoint.
    Routes to hospital, doctor, or patient onboarding with shared validation,
    account provisioning, email dispatch, and audit logging.
    """
    if target not in ("hospital", "doctor", "patient"):
        raise HTTPException(status_code=400, detail="target must be 'hospital', 'doctor', or 'patient'")

    if target == "hospital" and user.get("role") != "super_admin":
        raise HTTPException(status_code=403, detail="Super Admin role required to onboard a hospital.")
    if target == "doctor":
        raise HTTPException(status_code=503, detail="Separate doctor account onboarding is not configured.")
    if target in ("doctor", "patient"):
        hospital_id = payload.get("hospital_id") or payload.get("hospitalId")
        if not isinstance(hospital_id, str) or not hospital_id.strip():
            raise HTTPException(status_code=400, detail="hospital_id is required.")
        if payload.get("hospital_id") and payload.get("hospitalId") and payload["hospital_id"] != payload["hospitalId"]:
            raise HTTPException(status_code=400, detail="Conflicting hospital identifiers.")
        _require_hospital_scope(user, hospital_id)
        _exact_hospital(hospital_id)
        payload["hospital_id"] = hospital_id.strip().lower()
        if target == "patient" and payload.get("password") and not settings.USE_MOCK_DATA:
            raise HTTPException(status_code=503, detail="Patient registration requires verified email, phone, and MFA.")
    if target == "hospital" and payload.get("admin_customization") is not None:
        try:
            policy = AdminCustomizationPolicyRequest.model_validate(payload["admin_customization"])
        except ValueError as exc:
            raise HTTPException(status_code=422, detail="Invalid customization policy.") from exc
        _validate_customization_policy(policy)
        payload["admin_customization"] = policy.model_dump()

    if target == "hospital":
        try:
            payload["holidayCalendar"] = HolidayCalendarSchema.model_validate(
                payload.get("holidayCalendar") if payload.get("holidayCalendar") is not None else {}
            ).model_dump()
        except ValueError as exc:
            raise HTTPException(status_code=422, detail="Invalid holiday calendar configuration.") from exc

    try:
        return await onboard(target, payload, actor_email=user.get("email", "admin"))
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))


@router.post("/super-admin/onboard-hospital", summary="Complete Hospital & Doctor Onboarding (Super Admin only)")
async def onboard_hospital_endpoint(
    req: HospitalOnboardRequest,
    user: dict = Depends(require_super_admin_role),
    _llm_config: None = Depends(validate_llm_request),
):
    """
    Super Admin Onboarding Master Flow:
    Creates a hospital and lead doctor profile; doctor account activation is unavailable.
    """
    if req.admin_customization is not None:
        _validate_customization_policy(req.admin_customization)
    try:
        return await onboard("hospital", req.model_dump(), actor_email=user.get("email", "superadmin"))
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))


@router.put("/super-admin/hospitals/{hospital_id}/features", summary="Manage layout functionalities (Super Admin only)")
async def update_hospital_features_endpoint(
    hospital_id: str,
    req: HospitalFeaturesUpdateRequest,
    user: dict = Depends(require_super_admin_role),
):
    """
    Super Admin Feature & Layout Governor:
    Dynamically toggles functionalities what doctor can view and what patient can view.
    """
    hospital = _exact_hospital(hospital_id)
    if set(req.features) - CUSTOMIZABLE_FEATURES - SUPER_ADMIN_ONLY_FEATURES:
        raise HTTPException(status_code=422, detail="Unknown feature.")
    if req.adminCustomization is not None:
        _validate_customization_policy(req.adminCustomization)
        hospital["adminCustomization"] = req.adminCustomization.model_dump()
    hospital["features"] = {**(hospital.get("features") or {}), **req.features}
    hospital["featureLimits"] = {**(hospital.get("featureLimits") or {}), **req.features}
    save_hospital(hospital)
    return {
        "status": "success",
        "message": f"Features updated for '{hospital.get('name')}'.",
        "hospital_id": hospital_id,
        "features": hospital["features"],
        "adminCustomization": hospital.get("adminCustomization"),
    }


@router.put("/super-admin/hospitals/{hospital_id}", summary="Update hospital details (Super Admin only)")
async def update_hospital_details_endpoint(
    hospital_id: str,
    payload: dict,
    user: dict = Depends(require_super_admin_role),
):
    """Platform Super Admin: Updates hospital branding, contact, doctor, or configuration."""
    hospital = _exact_hospital(hospital_id)
    try:
        validate_llm_configuration(payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if payload.get("holidayCalendar") is not None:
        try:
            payload["holidayCalendar"] = HolidayCalendarSchema.model_validate(payload["holidayCalendar"]).model_dump()
        except ValueError as exc:
            raise HTTPException(status_code=422, detail="Invalid holiday calendar configuration.") from exc
    contact_updates = payload.get("contact")
    if isinstance(contact_updates, dict) and "googleReviewUrl" in contact_updates:
        try:
            contact_updates["googleReviewUrl"] = validate_google_review_url(
                contact_updates["googleReviewUrl"]
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    if "domain" in payload:
        try:
            domain = normalize_tenant_domain(payload["domain"])
            validate_tenant_host_availability(
                str(hospital.get("id") or hospital_id),
                domain,
                get_all_hospitals(),
                exclude_tenant_id=str(hospital.get("id") or hospital_id),
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        payload["domain"] = domain

    if "currencyOverride" in payload or (
        "currencyOverride" in hospital and isinstance(contact_updates, dict) and "address" in contact_updates
    ):
        override = payload.get("currencyOverride", hospital.get("currencyOverride"))
        if override is not None and not isinstance(override, str):
            raise HTTPException(status_code=422, detail="Invalid currency override.")
        override = override.strip().upper() if override else None
        existing_address = hospital.get("contact", {}).get("address", {})
        address = {**existing_address, **((contact_updates or {}).get("address") or {})}
        try:
            currency = resolve_facility_currency(address.get("country"), override)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        payload.update(currency=currency["code"], currencySymbol=currency["symbol"], currencyOverride=override)
    elif any(key in payload and payload[key] != hospital.get(key) for key in ("currency", "currencySymbol")):
        raise HTTPException(status_code=422, detail="Change the currency using currencyOverride.")

    if isinstance(contact_updates, dict) and isinstance(contact_updates.get("address"), dict):
        contact_updates["address"] = {
            **hospital.get("contact", {}).get("address", {}),
            **contact_updates["address"],
        }

    for k, v in payload.items():
        if k in ("id", "hospitalId", "hospital_id"):
            raise HTTPException(status_code=422, detail="Doctor identity and hospital assignment cannot be changed here.")
        if k != "id":
            if isinstance(v, dict) and isinstance(hospital.get(k), dict):
                hospital[k].update(v)
            else:
                hospital[k] = v
    hospital["updatedAt"] = datetime.now(timezone.utc).isoformat()
    save_hospital(hospital)
    return {
        "status": "success",
        "message": f"Hospital '{hospital.get('name')}' updated successfully.",
        "hospital": _public_hospital(hospital),
    }


@router.get("/hospitals/{hospital_id}/ai-governance")
async def get_ai_governance(hospital_id: str, response: Response, user: dict = Depends(require_admin_role)):
    _require_hospital_scope(user, hospital_id)
    response.headers["Cache-Control"] = "no-store"
    return _ai_governance_response(_exact_hospital(hospital_id))


def _ai_governance_response(hospital: dict) -> dict:
    if not ai_governance_enabled(hospital):
        return {
            "enabled": False, "llmConfig": None, "configurationEditable": False,
            "usageAvailable": False, "liveProvidersAvailable": False,
        }
    config = hospital.get("llmConfig", {})
    if not isinstance(config, dict):
        raise HTTPException(status_code=500, detail="Stored AI configuration is invalid.")
    try:
        public_config = HospitalLLMSchema.model_validate({
            key: value for key, value in config.items() if key in {"provider", "modelId"}
        }).model_dump(include={"provider", "modelId"})
    except ValueError as exc:
        raise HTTPException(status_code=500, detail="Stored AI configuration is invalid.") from exc
    return {
        "enabled": True, "llmConfig": public_config, "configurationEditable": settings.USE_MOCK_DATA,
        "usageAvailable": False, "liveProvidersAvailable": False,
    }


@router.put("/hospitals/{hospital_id}/ai-governance")
async def update_ai_governance(
    hospital_id: str, request: Request, response: Response, user: dict = Depends(require_admin_role),
):
    _require_hospital_scope(user, hospital_id)
    try:
        payload = await request.json()
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        raise HTTPException(status_code=400, detail="Invalid AI governance request.") from exc
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="Invalid AI governance request.")
    hospital = _exact_hospital(hospital_id)
    if not ai_governance_enabled(hospital):
        raise HTTPException(status_code=403, detail="AI features are not enabled for this partner.")
    if not settings.USE_MOCK_DATA:
        raise HTTPException(status_code=503, detail="AI settings updates are available only in synthetic mode.")
    if set(payload) != {"llmConfig"}:
        raise HTTPException(status_code=400, detail="Invalid AI governance request.")
    if not isinstance(payload["llmConfig"], dict) or set(payload["llmConfig"]) - {"provider", "modelId"}:
        raise HTTPException(status_code=400, detail="Invalid AI governance request.")
    try:
        config = validate_llm_configuration(payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if config is None:
        raise HTTPException(status_code=400, detail="AI configuration is required.")
    existing = hospital.get("llmConfig", {})
    if not isinstance(existing, dict):
        raise HTTPException(status_code=500, detail="Stored AI configuration is invalid.")
    save_hospital({
        "id": hospital["id"],
        "llmConfig": {**existing, **config.model_dump(exclude_unset=True)},
        "updatedAt": datetime.now(timezone.utc).isoformat(),
    })
    response.headers["Cache-Control"] = "no-store"
    return _ai_governance_response(_exact_hospital(hospital_id))


@router.put(
    "/super-admin/hospitals/{hospital_id}/doctors/{doctor_id}", summary="Update doctor details (Super Admin only)"
)
@router.put("/doctors/{doctor_id}", summary="Update doctor details")
async def update_doctor_endpoint(
    doctor_id: str,
    payload: dict,
    hospital_id: str | None = None,
    user: dict = Depends(require_admin_role),
):
    """Updates a doctor's credentials, qualifications, fees, and bio."""
    doc = get_doctor(doctor_id, hospital_id=hospital_id)
    if not doc or str(doc.get("id", "")).lower() != doctor_id.strip().lower():
        raise HTTPException(status_code=404, detail=f"Doctor '{doctor_id}' not found.")
    if user.get("role") != "super_admin":
        doc_hospital_id = doc.get("hospitalId") or doc.get("hospital_id")
        if not doc_hospital_id or (hospital_id and doc_hospital_id.lower() != hospital_id.lower()):
            raise HTTPException(status_code=403, detail="Doctor is not assigned to this hospital.")
        hospital = _exact_hospital(doc_hospital_id)
        _require_customization_scope(user, hospital)
        if "doctor" not in hospital.get("adminCustomization", {}).get("sections", []):
            raise HTTPException(status_code=403, detail="Doctor customization is not delegated.")

    try:
        if "id" in payload:
            raise ValueError("Doctor identity cannot be changed here.")
        validate_doctor_hospital_assignment(payload)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    doc.update(payload)
    doc["updatedAt"] = datetime.now(timezone.utc).isoformat()
    try:
        availability = DoctorAvailabilitySchema.model_validate(doc.get("availability") or {}).model_dump()
        validate_doctor_schedule(_exact_hospital(doc["hospitalId"]), availability)
        doc["availability"] = availability
        save_doctor(doc)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    # Sync to hospital tenant metadata if lead/primary
    h_id = hospital_id or doc.get("hospitalId")
    if h_id:
        h = get_hospital(h_id)
        if h:
            primary_doc = h.get("doctor") or {}
            if primary_doc.get("id") == doctor_id or primary_doc.get("email") == doc.get("email"):
                primary_doc.update(doc)
                h["doctor"] = primary_doc
                save_hospital(h)

    return {
        "status": "success",
        "message": f"Doctor '{doc.get('name')}' updated successfully.",
        "doctor": doc,
    }


@router.delete("/super-admin/hospitals/{hospital_id}", summary="Deactivate or delete hospital (Super Admin only)")
async def delete_hospital_endpoint(
    hospital_id: str,
    permanent: bool = Query(default=False, description="Permanent hard delete instead of soft deactivation"),
    user: dict = Depends(require_super_admin_role),
):
    """Platform Super Admin: Soft-deactivates or permanently removes a hospital tenant."""
    deleted = delete_hospital(hospital_id, soft_delete=not permanent)
    if not deleted:
        raise HTTPException(status_code=404, detail=f"Hospital '{hospital_id}' not found.")
    return {
        "status": "success",
        "message": f"Hospital '{deleted.get('name')}' successfully {'deactivated' if not permanent else 'deleted'}.",
        "hospital_id": hospital_id,
        "is_active": deleted.get("isActive", False),
    }


@router.delete(
    "/super-admin/hospitals/{hospital_id}/doctors/{doctor_id}", summary="Deactivate or remove doctor (Admin only)"
)
@router.delete("/doctors/{doctor_id}", summary="Deactivate or remove doctor")
async def delete_doctor_endpoint(
    doctor_id: str,
    hospital_id: str | None = None,
    permanent: bool = Query(default=False, description="Permanent hard delete instead of soft deactivation"),
    user: dict = Depends(require_admin_role),
):
    """Admin / Super Admin: Soft-deactivates or removes a doctor from the hospital roster."""
    doc = next((d for d in list_doctors(hospital_id, active_only=False) if d["id"] == doctor_id), None)
    if not doc:
        raise HTTPException(status_code=404, detail="Doctor not found.")
    _require_hospital_scope(user, doc["hospitalId"])
    deleted = delete_doctor(doctor_id, hospital_id=doc["hospitalId"], soft_delete=not permanent)
    if not deleted:
        raise HTTPException(status_code=404, detail=f"Doctor '{doctor_id}' not found.")
    return {
        "status": "success",
        "message": f"Doctor '{deleted.get('name')}' successfully {'deactivated' if not permanent else 'deleted'}.",
        "doctor_id": doctor_id,
        "is_active": deleted.get("isActive", False),
    }


@router.put("/hospitals/{hospital_id}/customization", summary="Update hospital customization & doctor bio (Admin)")
async def update_hospital_customization_endpoint(
    hospital_id: str,
    payload: dict,
    user: dict = Depends(require_admin_role),
):
    """
    Hospital Admin & Super Admin: Updates hospital branding, contact info, operating hours,
    and doctor credentials from the Customization Tab with real-time persistent SSOT.
    """
    hospital = _exact_hospital(hospital_id)
    _require_customization_scope(user, hospital)
    if user.get("role") != "super_admin":
        sections = hospital.get("adminCustomization", {}).get("sections", [])
        permitted = set().union(*(CUSTOMIZATION_SECTIONS.get(section, set()) for section in sections))
        if set(payload) - permitted:
            raise HTTPException(status_code=403, detail="Customization section is not delegated.")
    if isinstance(payload.get("doctor"), dict):
        try:
            validate_doctor_hospital_assignment(payload["doctor"])
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
    try:
        validate_llm_configuration(payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    try:
        updated = update_hospital_customization(hospital_id, payload)
        return {
            "status": "success",
            "message": f"Customization for '{updated.get('name')}' saved and synchronized live.",
            "hospital": _public_hospital(updated),
        }
    except ValueError as ve:
        raise HTTPException(status_code=404, detail=str(ve))


@router.post("/hospitals", summary="Create a new hospital tenant (Super Admin only)")
async def create_hospital_endpoint(
    req: HospitalCreateRequest,
    user: dict = Depends(require_super_admin_role),
    _llm_config: None = Depends(validate_llm_request),
):
    """Platform Super Admin: Registers a new hospital tenant with branding and features."""
    try:
        new_h = create_hospital(req.model_dump())
        return {"status": "created", "hospital": _public_hospital(new_h)}
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))


@router.post("/doctors", summary="Register a new doctor in hospital roster (Admin only)")
async def create_doctor_endpoint(
    req: DoctorCreateRequest,
    user: dict = Depends(require_admin_role),
):
    """Admin / Super Admin: Provisions a doctor profile for the designated hospital."""
    _require_hospital_scope(user, req.hospital_id)
    hospital = _exact_hospital(req.hospital_id)
    try:
        data = req.model_dump()
        validate_doctor_schedule(hospital, data["availability"])
        new_doc = create_doctor(data)
        return {"status": "created", "doctor": new_doc}
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))


@router.get("/hospitals", summary="List all active hospital tenants")
@router.get("/clinics", include_in_schema=False)
async def list_hospitals_endpoint(active_only: bool = Query(default=True)):
    """Returns list of registered hospital/clinic tenants."""
    return [_public_hospital(hospital) for hospital in list_hospitals(active_only=active_only)]


@router.get("/hospitals/active", summary="Resolve active hospital from request headers or subdomain")
async def get_active_hospital_endpoint(
    x_tenant_id: str | None = Header(None, alias="X-Tenant-ID"),
    host: str | None = Header(None),
):
    """
    Returns active hospital configuration resolved from X-Tenant-ID header, host domain, or default.
    """
    headers = {}
    if x_tenant_id:
        headers["x-tenant-id"] = x_tenant_id
    if host:
        headers["host"] = host
    hospital = _exact_hospital(x_tenant_id) if x_tenant_id else resolve_hospital(headers=headers)
    return _public_hospital(hospital)


@router.get("/hospitals/{hospital_id}", summary="Get hospital tenant by ID or slug")
@router.get("/clinics/{hospital_id}", include_in_schema=False)
async def get_hospital_endpoint(hospital_id: str):
    """Retrieves hospital profile, branding, contacts, and features."""
    target = hospital_id.strip().lower()
    h = next((h for h in get_all_hospitals() if target in (str(h.get("id", "")).lower(), str(h.get("slug", "")).lower())), None)
    if h is None:
        raise HTTPException(status_code=404, detail=f"Hospital '{hospital_id}' not found")
    return _public_hospital(h)


@router.get("/hospitals/{hospital_id}/doctors", summary="List doctors for a specific hospital")
async def list_hospital_doctors_endpoint(hospital_id: str, active_only: bool = Query(default=True)):
    """Returns doctors roster for the specified hospital."""
    return list_doctors(hospital_id=hospital_id, active_only=active_only)


@router.get("/doctors", summary="List all doctors across hospital network")
async def list_all_doctors_endpoint(
    hospital_id: str | None = Query(default=None),
    active_only: bool = Query(default=True),
):
    """Returns doctors roster, optionally filtered by hospital."""
    return list_doctors(hospital_id=hospital_id, active_only=active_only)


@router.get("/doctors/{doctor_id}", summary="Get doctor profile by ID")
async def get_doctor_endpoint(doctor_id: str):
    """Retrieves doctor qualifications, license ID, specialties, and bio."""
    d = get_doctor(doctor_id)
    if not d:
        raise HTTPException(status_code=404, detail=f"Doctor '{doctor_id}' not found")
    return d


@router.get("/hospitals/{hospital_id}/features", summary="Get active feature flags for hospital")
async def get_hospital_features(hospital_id: str):
    """Returns live feature flag state for the hospital tenant."""
    hospital = _exact_hospital(hospital_id)
    return {
        "hospital_id": hospital_id,
        "features": hospital.get("features", {}),
        "updated_at": hospital.get("updatedAt"),
    }


@router.patch("/hospitals/{hospital_id}/features", summary="Update feature flags (admin only)")
async def update_hospital_features(
    hospital_id: str,
    features: dict[str, bool],
    user: dict = Depends(require_admin_role),
):
    """Admin-only: Atomically updates feature flags and persists to hospital tenant config."""
    hospital = _exact_hospital(hospital_id)
    _require_customization_scope(user, hospital)
    if set(features) - CUSTOMIZABLE_FEATURES - SUPER_ADMIN_ONLY_FEATURES:
        raise HTTPException(status_code=422, detail="Unknown feature.")
    limits = hospital.get("featureLimits") or dict(hospital.get("features") or {})
    if user.get("role") != "super_admin":
        if set(features) & SUPER_ADMIN_ONLY_FEATURES:
            raise HTTPException(status_code=403, detail="Only a super administrator can enable AI governance.")
        delegated = set(hospital.get("adminCustomization", {}).get("features", []))
        if set(features) - delegated:
            raise HTTPException(status_code=403, detail="Feature is not delegated.")
        if any(value and not limits.get(key, False) for key, value in features.items()):
            raise HTTPException(status_code=403, detail="Feature is disabled by the super administrator.")
    else:
        limits = {**limits, **features}
    current_features = hospital.get("features", {})
    updated_features = {**current_features, **features}
    updated_record = {
        **hospital,
        "features": updated_features,
        "featureLimits": limits,
        "updatedAt": datetime.now(timezone.utc).isoformat(),
    }
    save_hospital(updated_record)
    return {"status": "updated", "hospital_id": hospital_id, "features": updated_features}
