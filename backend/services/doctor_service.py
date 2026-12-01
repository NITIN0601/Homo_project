"""
Doctor & Practitioner Domain Service.
Manages multi-doctor roster, qualifications, credentials, and schedule ownership.
Supports 1 to N doctors per hospital with dynamic practitioner resolution.
"""

import logging
import uuid
from datetime import datetime, timezone
from typing import Any

from core.config import settings
from services.data_store import InterProcessLock, load_json, save_json

logger = logging.getLogger("doctor_service")

DOCTORS_FILE = "doctors.json"
_roster_lock = InterProcessLock("doctor_roster.lock")


def validate_doctor_hospital_assignment(updates: dict[str, Any]) -> None:
    if "hospitalId" in updates or "hospital_id" in updates:
        raise ValueError("Doctor hospital assignment cannot be changed here.")


def get_all_doctors() -> list[dict[str, Any]]:
    """Retrieves all doctor records from the persistent store."""
    return load_json(DOCTORS_FILE, default=[], use_cache=False)


def list_doctors(hospital_id: str | None = None, active_only: bool = True) -> list[dict[str, Any]]:
    """
    Returns list of doctors, optionally scoped to a specific hospital or active state.
    """
    doctors = get_all_doctors()
    if hospital_id:
        h_id = hospital_id.strip().lower()
        doctors = [
            d
            for d in doctors
            if str(d.get("hospitalId") or d.get("hospital_id") or "").strip().lower() == h_id
        ]
    if active_only:
        doctors = [d for d in doctors if d.get("isActive", True)]
    return doctors


def get_primary_doctor(hospital_id: str | None = None) -> dict[str, Any] | None:
    """
    Returns the primary physician for the specified hospital.
    Falls back to the first active doctor or standard fallback.
    """
    doctors = list_doctors(hospital_id=hospital_id, active_only=True)
    if not doctors:
        if settings.USE_MOCK_DATA:
            doctor = _fallback_doctor()
            if hospital_id:
                doctor["hospitalId"] = hospital_id
            return doctor
        return None

    # Find doctor marked with isPrimary: true
    for d in doctors:
        if d.get("isPrimary", False):
            return d

    return doctors[0]


def get_doctor(doctor_id: str | None = None, hospital_id: str | None = None) -> dict[str, Any] | None:
    """
    Retrieves doctor entity by ID.
    If doctor_id is omitted or not found, resolves the primary doctor for the given hospital.
    """
    if not doctor_id:
        return get_primary_doctor(hospital_id)

    target_id = doctor_id.strip().lower()
    for d in get_all_doctors():
        if str(d.get("id", "")).lower() != target_id and str(d.get("licenseId", "")).lower() != target_id:
            continue
        doctor_hospital = str(d.get("hospitalId") or d.get("hospital_id") or "").strip().lower()
        if hospital_id and doctor_hospital != hospital_id.strip().lower():
            return None
        return d if d.get("isActive", True) else None
    return None


def save_doctor(doctor_data: dict[str, Any]) -> dict[str, Any]:
    """Creates or updates a doctor profile in the roster."""
    doc_id = doctor_data.get("id")
    if not doc_id:
        raise ValueError("Doctor record must contain an 'id'")

    with _roster_lock:
        doctors = get_all_doctors()
        if any(d["id"] != doc_id and d.get("hospitalId") == doctor_data.get("hospitalId")
               and (d.get("email") or "").lower() == (doctor_data.get("email") or "").lower() for d in doctors):
            raise ValueError("A physician with this email already exists in the hospital roster.")
        if doctor_data.get("isPrimary"):
            for doctor in doctors:
                if doctor.get("hospitalId") == doctor_data.get("hospitalId"):
                    doctor["isPrimary"] = doctor["id"] == doc_id
        idx = next((i for i, d in enumerate(doctors) if d.get("id") == doc_id), None)
        if idx is not None:
            doctors[idx] = {**doctors[idx], **doctor_data}
        else:
            doctors.append(doctor_data)
        save_json(DOCTORS_FILE, doctors)
    return doctor_data


def create_doctor(data: dict[str, Any]) -> dict[str, Any]:
    """Dynamically creates a new doctor in the roster."""
    hospital_id = data.get("hospital_id") or data.get("hospitalId")
    if not hospital_id:
        raise ValueError("hospital_id is required to create a doctor.")

    doc_id = data.get("id") or f"doc-{uuid.uuid4().hex}"
    record = {
        "id": doc_id,
        "hospitalId": hospital_id.strip().lower(),
        "name": data.get("name", "Dr. Practitioner"),
        "shortName": data.get("short_name") or data.get("shortName") or data.get("name", "Dr. Practitioner").split(",")[0],
        "title": data.get("title") or data.get("name", "Doctor of Medicine"),
        "regNo": data.get("reg_no") or data.get("regNo") or f"REG-{uuid.uuid4().hex[:6].upper()}",
        "licenseId": data.get("license_id") or f"LIC-{doc_id.upper()}",
        "email": data.get("email", f"{doc_id}@clinic.org"),
        "phone": data.get("phone", "+91 98450 12345"),
        "experienceYears": data.get("experience_years", data.get("experienceYears", 5)),
        "qualifications": data.get("qualifications", "BHMS, MD"),
        "specialties": data.get("specialties") or ["General Practice"],
        "calendarId": data.get("calendar_id") or data.get("calendarId"),
        "avatarUrl": data.get("avatar_url") or "/assets/doctor-placeholder.jpg",
        "bio": data.get("bio") or "Dedicated medical professional providing personalized healthcare.",
        "consultationFee": float(data.get("consultationFee", data.get("consultation_fee", 750.0))),
        "availability": data.get("availability") or {},
        "isPrimary": bool(data.get("is_primary", data.get("isPrimary", False))),
        "isActive": True,
    }
    return save_doctor(record)


def delete_doctor(doctor_id: str, hospital_id: str | None = None, soft_delete: bool = True) -> dict[str, Any] | None:
    """
    Deletes or deactivates a doctor from the roster.
    Defaults to soft-delete to preserve patient historical records and appointment logs.
    """
    doctors = get_all_doctors()
    target_id = doctor_id.strip().lower()
    idx = next((i for i, d in enumerate(doctors) if d.get("id", "").lower() == target_id), None)
    if idx is None:
        return None

    target = doctors[idx]
    if hospital_id and target.get("hospitalId", "").lower() != hospital_id.strip().lower():
        return None

    if soft_delete:
        target["isActive"] = False
        target["isPrimary"] = False
        target["deactivatedAt"] = datetime.now(timezone.utc).isoformat()
        doctors[idx] = target
    else:
        target = doctors.pop(idx)

    save_json(DOCTORS_FILE, doctors)
    logger.info(f"Doctor '{doctor_id}' {'soft-deactivated' if soft_delete else 'permanently removed'}.")
    return target


def _fallback_doctor() -> dict[str, Any]:
    """Safety fallback doctor entity if store is completely empty."""
    return {
        "id": getattr(settings, "DEFAULT_DOCTOR_ID", "doc-default"),
        "hospitalId": getattr(settings, "DEFAULT_HOSPITAL_ID", "default"),
        "name": getattr(settings, "DOCTOR_NAME", "Dr. Primary Physician, MD"),
        "shortName": getattr(settings, "DOCTOR_SHORT_NAME", "Dr. Primary"),
        "title": getattr(settings, "DOCTOR_NAME", "Dr. Primary Physician, MD"),
        "email": getattr(settings, "DOCTOR_EMAIL", "doctor@example.com"),
        "phone": getattr(settings, "HOSPITAL_PHONE", "+1 555-0100"),
        "specialties": ["General Medicine", "Holistic Health"],
        "calendarId": "primary",
        "isPrimary": True,
        "isActive": True,
    }
