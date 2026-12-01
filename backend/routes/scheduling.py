"""
Scheduling & Calendar Route Handlers.
Handles appointment booking, slot locking, Google Calendar synchronization,
configured public holidays feed, and doctor blocked dates.
"""

import hashlib
import json
import logging
from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import uuid4

from core.config import settings
from core.security import get_current_user_optional, require_permission, scope_items_to_patient_or_admin
from fastapi import APIRouter, Body, Depends, HTTPException, Query, Request, Response, status
from holiday_utils import build_google_holidays_feed, resolve_hospital_holiday_calendar
from schemas.scheduling import (
    AppointmentStatusUpdate,
    AppointmentDoctorAssignment,
    BookAppointmentRequest,
    ContinuityPreferenceResponse,
    DirectAppointmentCreateRequest,
    SchedulingAvailabilityResponse,
    AvailableConsultationSlot,
    BlockedCalendarDateRequest,
    BlockNoticeUpdate,
)
from services.calendar_service import (
    fetch_google_calendar_holidays,
    filter_holidays_by_month,
    get_holiday_file_path,
)
from services.continuity_service import resolve_patient_doctor_continuity
from services.data_store import (
    InterProcessLock,
    get_all_appointments,
    get_all_blocked_dates,
    save_appointment,
    save_blocked_dates,
    update_appointment_status,
)
from services import doctor_service, hospital_service
from services.google_calendar import (
    create_google_calendar_event,
    validate_email_address,
    validate_future_date,
)
from services.scheduling_service import appointment_overlaps_slot, normalize_slot, operational_slots, slot_capacity, slot_start
from services.notification_service import (
    send_appointment_confirmation,
    send_appointment_whatsapp_notification,
)
from services.supabase_service import (
    fetch_appointments_from_supabase,
    sync_appointment_to_supabase,
    update_appointment_status_in_supabase,
)

logger = logging.getLogger("scheduling_routes")

router = APIRouter(tags=["Scheduling & Calendar"])

# Inter-process kernel lock for slot reservation across multi-worker processes
_booking_lock = InterProcessLock("appointment_booking.lock")


def _booking_context(hospital_id: str | None, user: dict | None = None) -> tuple[dict, list[dict]]:
    try:
        hospital = hospital_service.get_hospital(hospital_id or (user or {}).get("hospital_id"))
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    if user and user.get("role") != "super_admin":
        if (user.get("hospital_id") or "").strip().lower() != hospital["id"]:
            raise HTTPException(status_code=403, detail="User is not assigned to this hospital.")
    return hospital, doctor_service.list_doctors(hospital["id"])


def _check_capacity(hospital: dict, doctors: list[dict], date: str, slot: str,
                    doctor_id: str | None, exclude_id: str | None = None) -> dict | None:
    doctor = next((d for d in doctors if d["id"] == doctor_id), None) if doctor_id else None
    if doctor_id and not doctor:
        raise HTTPException(status_code=404, detail="Active doctor is not assigned to this hospital.")
    if not doctors:
        raise HTTPException(status_code=503, detail="No active doctors are configured for this hospital.")
    try:
        capacity = slot_capacity(hospital, doctors, get_all_appointments(use_cache=False),
                                 get_all_blocked_dates(use_cache=False), date, slot, exclude_id)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    if not capacity["available_capacity"] or (doctor_id and doctor_id not in capacity["available_doctor_ids"]):
        raise HTTPException(status_code=409, detail="No available doctor capacity for this consultation slot.")
    return doctor


def _booking_policies(hospital: dict) -> dict:
    legal = hospital.get("legal") or {}
    terms = legal.get("termsConditionsText")
    privacy = legal.get("privacyPolicyText")
    if not isinstance(terms, str) or not terms.strip() or not isinstance(privacy, str) or not privacy.strip():
        raise HTTPException(status_code=503, detail="This facility has not configured both booking policies. Please contact the facility.")
    content = {"hospital_id": hospital["id"], "terms": terms, "privacy": privacy}
    encoded = json.dumps(content, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return {**content, "version": hashlib.sha256(encoded).hexdigest()}


def _patient_id(user: dict | None) -> str | None:
    if not user or user.get("role") != "patient":
        return None
    identity = user.get("id") or user.get("sub")
    if not isinstance(identity, str) or not identity.strip():
        raise HTTPException(status_code=401, detail="A patient identity is required.")
    return identity


def _previous_policy_acceptance(hospital_id: str, patient_id: str | None, version: str) -> dict | None:
    if not patient_id:
        return None
    for appointment in get_all_appointments(use_cache=False):
        evidence = appointment.get("policyAcceptance")
        if (
            appointment.get("hospitalId") == hospital_id
            and appointment.get("patientId") == patient_id
            and isinstance(evidence, dict)
            and evidence.get("accepted_by") == patient_id
            and evidence.get("hospital_id") == hospital_id
            and evidence.get("version") == version
            and evidence.get("terms_accepted") is True
            and evidence.get("privacy_accepted") is True
        ):
            return evidence
    return None


@router.get("/hospitals/{hospital_id}/booking-policies", summary="Current guest booking policies")
async def get_booking_policies(hospital_id: str, response: Response,
                               user: dict | None = Depends(get_current_user_optional)):
    try:
        hospital = hospital_service.get_hospital(hospital_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    response.headers["Cache-Control"] = "no-store"
    policies = _booking_policies(hospital)
    patient_id = _patient_id(user)
    assigned_hospital = (user or {}).get("hospital_id")
    already_accepted = bool(
        patient_id and isinstance(assigned_hospital, str)
        and assigned_hospital.strip().lower() == hospital["id"]
        and _previous_policy_acceptance(hospital["id"], patient_id, policies["version"])
    )
    return {**policies, "already_accepted": already_accepted}


@router.get("/scheduling/availability", response_model=SchedulingAvailabilityResponse,
            summary="Public doctor-slot capacity, without patient information")
async def get_scheduling_availability(
    hospital_id: str,
    date: str = Query(..., pattern=r"^\d{4}-\d{2}-\d{2}$"),
    days: int = Query(1, ge=1, le=3),
    doctor_id: str | None = None,
):
    hospital, doctors = _booking_context(hospital_id)
    selected = [d for d in doctors if d["id"] == doctor_id] if doctor_id else doctors
    if doctor_id and not selected:
        raise HTTPException(status_code=404, detail="Active doctor is not assigned to this hospital.")
    slots = []
    try:
        start = datetime.strptime(date, "%Y-%m-%d")
        appointments = get_all_appointments(use_cache=False)
        blocks = get_all_blocked_dates()
        for offset in range(days):
            day = (start + timedelta(days=offset)).date().isoformat()
            for slot in sorted({s for d in selected for s in operational_slots(hospital, d, day)}):
                capacity = slot_capacity(hospital, doctors, appointments, blocks, day, slot)
                if doctor_id and doctor_id not in capacity["available_doctor_ids"]:
                    capacity["available_capacity"] = 0
                    capacity["available_doctor_ids"] = []
                slots.append(capacity)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {"hospital_id": hospital["id"], "slots": slots}


@router.get("/geo/detect", summary="Detect client timezone and country from incoming IP / reverse-proxy headers")
async def detect_client_geo(request: Request):
    """
    Automated zero-configuration geo-location:
    Inspects Cloudflare edge headers (CF-Timezone, CF-IPCountry),
    reverse proxy forwarded IP headers (X-Forwarded-For, X-Real-IP),
    or falls back to system local environment.
    """
    cf_timezone = request.headers.get("CF-Timezone")
    cf_country = request.headers.get("CF-IPCountry")
    forwarded_for = request.headers.get("X-Forwarded-For")
    real_ip = request.headers.get("X-Real-IP")
    client_ip = (
        forwarded_for.split(",")[0].strip()
        if forwarded_for
        else (real_ip or (request.client.host if request.client else "127.0.0.1"))
    )

    if cf_timezone:
        return {
            "status": "success",
            "ip": client_ip,
            "country": cf_country or "Unknown",
            "timezone": cf_timezone,
            "detection_source": "edge_proxy_header",
        }

    return {
        "status": "success",
        "ip": client_ip,
        "country": "Detected",
        "timezone": "America/New_York"
        if client_ip.startswith("127.") or client_ip in ("::1", "localhost")
        else "Asia/Kolkata",
        "detection_source": "network_ip_resolver",
    }


def _holiday_calendar_for_request(request: Request, user: dict | None = None) -> dict[str, str]:
    try:
        hospital = hospital_service.resolve_hospital(headers=dict(request.headers))
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    if user and user.get("role") != "super_admin" and (user.get("hospital_id") or "").strip().lower() != hospital["id"]:
        raise HTTPException(status_code=403, detail="User is not assigned to this hospital.")
    calendar = resolve_hospital_holiday_calendar(hospital)
    if calendar is None:
        raise HTTPException(status_code=409, detail="This clinic has no holiday calendar configured. Contact the administrator.")
    return calendar


@router.get("/calendar/holidays", summary="Fetch the clinic's configured public holidays")
async def list_holidays_endpoint(
    request: Request,
    year: int | None = Query(default=None, ge=2024, le=2100),
    month: int | None = Query(default=None, ge=1, le=12),
):
    year = year or datetime.now(timezone.utc).year
    calendar = _holiday_calendar_for_request(request)
    try:
        holidays = await fetch_google_calendar_holidays(
            year, calendar["countryId"], calendar["languageCode"]
        )
        if month:
            holidays = filter_holidays_by_month(holidays, month)
        return {
            "calendar_id": build_google_holidays_feed(calendar["countryId"], calendar["languageCode"])[0],
            "year": year,
            "month": month,
            "count": len(holidays),
            "holidays": holidays,
        }
    except (RuntimeError, OSError) as exc:
        logger.warning("Failed to fetch public holidays: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Failed to fetch the public holiday calendar.",
        ) from exc


@router.post(
    "/calendar/holidays/sync",
    summary="Sync configured public holidays from Google Calendar to persistent storage",
)
async def sync_holidays_endpoint(
    request: Request,
    year: int | None = Query(default=None, ge=2024, le=2100),
    user: dict = Depends(require_permission("appointments.manage", allow_super_admin=True)),
):
    year = year or datetime.now(timezone.utc).year
    calendar = _holiday_calendar_for_request(request, user)
    try:
        holidays = await fetch_google_calendar_holidays(
            year, calendar["countryId"], calendar["languageCode"], force_refresh=True
        )
        return {
            "status": "success",
            "message": f"Successfully synced and persisted {len(holidays)} public holidays for {year} to local disk storage.",
            "year": year,
            "count": len(holidays),
            "storage_file": get_holiday_file_path(year, calendar["countryId"], calendar["languageCode"]).name,
            "calendar_id": build_google_holidays_feed(calendar["countryId"], calendar["languageCode"])[0],
        }
    except (RuntimeError, OSError) as exc:
        logger.warning("Holiday sync failed: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Holiday sync failed.",
        ) from exc


@router.get("/calendar/check-date", summary="Check if a specific date is a public holiday")
async def check_holiday_date_endpoint(request: Request, date: str = Query(..., pattern=r"^\d{4}-\d{2}-\d{2}$", examples=["2026-11-08"])):
    calendar = _holiday_calendar_for_request(request)
    try:
        year = int(date.split("-")[0])
        holidays = await fetch_google_calendar_holidays(year, calendar["countryId"], calendar["languageCode"])
        matching = [h for h in holidays if h.get("date") == date]
        is_holiday = len(matching) > 0
        return {
            "date": date,
            "is_holiday": is_holiday,
            "holiday": matching[0] if is_holiday else None,
        }
    except (RuntimeError, OSError) as exc:
        logger.warning("Holiday date check failed: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Holiday date check failed.",
        ) from exc


@router.post("/book-appointment", status_code=status.HTTP_201_CREATED, summary="Book an appointment slot")
async def book_appointment_endpoint(req: BookAppointmentRequest, user: dict | None = Depends(get_current_user_optional)):
    if not validate_email_address(req.user_email):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Invalid email address format: '{req.user_email}'. Must be a valid email (e.g. name@domain.com).",
        )

    if not validate_future_date(req.start_time):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Appointment start date/time must be strictly in the future.",
        )

    hospital, doctors = _booking_context(req.hospital_id, user)
    if user and user.get("role") == "patient" and req.user_email.lower() != (user.get("email") or "").lower():
        raise HTTPException(status_code=403, detail="Patients can only book using their own identity.")
    try:
        start = datetime.fromisoformat(req.start_time.replace("Z", "+00:00"))
        end = datetime.fromisoformat(req.end_time.replace("Z", "+00:00"))
        facility_zone = slot_start(hospital, start.date().isoformat(), "00:00").tzinfo
        start = start.replace(tzinfo=facility_zone) if start.tzinfo is None else start.astimezone(facility_zone)
        end = end.replace(tzinfo=facility_zone) if end.tzinfo is None else end.astimezone(facility_zone)
        if end <= start or end - start > timedelta(minutes=int(hospital.get("hours", {}).get("consultationSlotMinutes") or 30)):
            raise ValueError("End time must follow the start within one consultation slot.")
        date_part, time_part = start.date().isoformat(), start.strftime("%H:%M")
        target_facility_date = req.hospital_date or date_part
        target_facility_slot = normalize_slot(req.hospital_slot or time_part)
        if target_facility_date != date_part or target_facility_slot != time_part:
            raise ValueError("Hospital slot must match the appointment start time.")
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    with _booking_lock:
        policy_evidence = None
        if user is None or user.get("role") == "patient":
            patient_id = _patient_id(user)
            acceptance = req.policy_acceptance
            hospital, doctors = _booking_context(req.hospital_id, user)
            policies = _booking_policies(hospital)
            if acceptance and acceptance.version != policies["version"]:
                raise HTTPException(status_code=412, detail="The facility's policies have changed. Please review and accept them again.")
            if acceptance and (not acceptance.terms_accepted or not acceptance.privacy_accepted):
                raise HTTPException(status_code=422, detail="Accept both the terms and privacy policy to book.")
            previous = _previous_policy_acceptance(hospital["id"], patient_id, policies["version"])
            if previous:
                policy_evidence = dict(previous)
            elif acceptance:
                policy_evidence = {
                    **policies,
                    "terms_accepted": True,
                    "privacy_accepted": True,
                    "accepted_at": datetime.now(timezone.utc).isoformat(),
                    **({"accepted_by": patient_id} if patient_id else {}),
                }
            else:
                raise HTTPException(status_code=422, detail="Accept both the terms and privacy policy to book.")
        doctor = _check_capacity(hospital, doctors, target_facility_date, target_facility_slot, req.doctor_id)

        continuity_info = resolve_patient_doctor_continuity(
            hospital_id=hospital.get("id"),
            patient_identifier=req.user_email if user else "",
            preferred_date=target_facility_date or date_part,
            preferred_slot=target_facility_slot or time_part,
        )
        cont_status = (
            "Continuing Care"
            if continuity_info.get("status") == "preferred_doctor_available"
            else (
                f"Transferred from {continuity_info.get('previous_doctor_name')}"
                if continuity_info.get("previous_doctor_name")
                else "New Patient"
            )
        )

        apt_record = {
            "id": f"apt-{uuid4().hex}",
            "hospitalId": hospital.get("id"),
            "hospitalName": hospital.get("name"),
            "doctorId": doctor["id"] if doctor else None,
            "doctorName": doctor["name"] if doctor else None,
            "patientId": (user or {}).get("id") or (user or {}).get("sub") or f"guest-{uuid4().hex}",
            "patientName": req.user_name,
            "patientPhone": req.user_phone or "",
            "patientEmail": req.user_email,
            "date": req.user_date or date_part,
            "time": req.user_time or time_part,
            "slot": target_facility_slot or time_part,
            "hospitalDate": target_facility_date or date_part,
            "hospitalSlot": target_facility_slot or time_part,
            "hospitalTime": target_facility_slot or time_part,
            "userDate": req.user_date or date_part,
            "userTime": req.user_time or time_part,
            "userTimezone": req.user_timezone,
            "start_time": req.start_time,
            "end_time": req.end_time,
            "type": req.consultation_type
            or (
                "Online Tele-Consultation"
                if req.user_timezone and req.user_timezone != "Asia/Kolkata"
                else "In-Person Hospital Visit"
            ),
            "chiefReason": req.description or "Clinical Consultation",
            "status": "Confirmed" if doctor else "Pending",
            "continuityStatus": cont_status,
            "calendarEventId": None,
            "createdAt": datetime.now().isoformat(),
        }
        if policy_evidence:
            apt_record["policyAcceptance"] = policy_evidence
        save_appointment(apt_record)

    # External Calendar Sync
    calendar_id = doctor.get("calendarId") if doctor else None
    if calendar_id == "primary" and len(doctors) > 1:
        calendar_id = None
        logger.warning("Independent doctor calendars must be configured for hospital %s.", hospital["id"])
    cal_res = {"success": False, "status": "not_configured" if doctor else "awaiting_doctor_assignment"}
    if calendar_id:
        cal_res = await create_google_calendar_event(
            user_email=req.user_email,
            user_name=req.user_name,
            start_time_iso=req.start_time,
            end_time_iso=req.end_time,
            summary=req.summary or f"Consultation — {hospital.get('name')}",
            description=req.description or f"Clinical consultation with {doctor['name']}",
            calendar_id=calendar_id,
            doctor_email=doctor.get("email"),
            doctor_name=doctor.get("shortName", doctor["name"]),
        )

    if calendar_id and not cal_res.get("success"):
        with _booking_lock:
            update_appointment_status(apt_record["id"], "Cancelled")
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Google Calendar API Error: {cal_res.get('error')}",
        )

    if cal_res.get("success"):
        apt_record["calendarEventId"] = cal_res.get("event_id")
        with _booking_lock:
            save_appointment(apt_record)

    # Automated Dispatch: Email & WhatsApp Confirmations
    h_city = hospital.get("contact", {}).get("address", {}).get("city", "Bengaluru")
    hospital_loc_str = f"{hospital.get('name')}, {h_city}"

    email_res = await send_appointment_confirmation(
        customer_email=req.user_email,
        customer_name=req.user_name,
        appointment_time=f"{date_part} at {time_part}",
        doctor_name=doctor["name"] if doctor else "Reception assignment pending",
        hospital_location=hospital_loc_str,
        hospital_id=hospital["id"],
        doctor_id=doctor["id"] if doctor else None,
        appointment_status=apt_record["status"],
        calendar_invitation_sent=bool(cal_res.get("success")),
    )

    wa_res = {"success": False, "status": "no_patient_phone"}
    if req.user_phone:
        wa_res = await send_appointment_whatsapp_notification(
            phone=req.user_phone,
            customer_name=req.user_name,
            appointment_time=f"{date_part} at {time_part}",
            doctor_name=doctor.get("shortName", doctor["name"]) if doctor else "Reception assignment pending",
            hospital_location=hospital.get("name"),
            hospital_id=hospital["id"],
            appointment_status=apt_record["status"],
        )

    await sync_appointment_to_supabase(apt_record)

    return {
        "status": "success",
        "message": "Appointment saved." if doctor else "Slot reserved; reception will assign an available doctor.",
        "appointment": apt_record,
        "calendar_event": cal_res,
        "email_delivery": email_res,
        "whatsapp_delivery": wa_res,
    }


@router.get(
    "/scheduling/continuity-preference",
    response_model=ContinuityPreferenceResponse,
    summary="Resolve patient doctor continuity preference & availability fallback",
)
async def get_continuity_preference_endpoint(
    hospital_id: str | None = Query(default=None, description="Hospital Tenant ID"),
    identifier: str = Query(..., description="Patient email or phone number"),
    date: str | None = Query(default=None, description="Preferred appointment date YYYY-MM-DD"),
    slot: str | None = Query(default=None, description="Preferred time slot HH:MM"),
    user: dict | None = Depends(get_current_user_optional),
):
    """
    Evaluates patient consultation history and resolves doctor continuity.
    - If returning patient: preferences their previous treating doctor.
    - If previous doctor is inactive: recommends active colleague with case transfer note.
    - If previous doctor is fully booked on preferred date: suggests next available date or alternate colleague.
    """
    hospital, _ = _booking_context(hospital_id, user)
    if user and user.get("role") == "patient" and identifier.lower() not in {
        (user.get("email") or "").lower(), (user.get("phone") or "").lower(),
    }:
        raise HTTPException(status_code=403, detail="Patients can only request their own continuity preference.")
    res = resolve_patient_doctor_continuity(
        hospital_id=hospital["id"],
        patient_identifier=identifier if user else "",
        preferred_date=date,
        preferred_slot=slot,
    )
    return res


@router.get("/appointments", summary="List all booked appointments")
async def list_appointments_endpoint(
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    status_filter: str | None = Query(None, alias="status"),
    user: dict[str, Any] | None = Depends(get_current_user_optional),
):
    sb_appointments = await fetch_appointments_from_supabase()
    all_apts = sb_appointments if sb_appointments else get_all_appointments()
    if sb_appointments:
        try:
            for apt in sb_appointments:
                save_appointment(apt)
        except Exception as exc:
            logger.debug(f"Local appointment cache mirror notice: {exc}")

    scoped = scope_items_to_patient_or_admin(
        all_apts,
        user,
        id_fields=("patientId", "patientEmail", "user_email"),
        required_permission="appointments.read",
    )
    if status_filter:
        scoped = [a for a in scoped if (a.get("status") or "").lower() == status_filter.lower()]

    # Return paginated items
    return scoped[offset : offset + limit]


@router.post("/appointments", summary="Create or persist appointment")
async def create_appointment_endpoint(payload: DirectAppointmentCreateRequest,
                                      user: dict = Depends(require_permission("appointments.manage", allow_super_admin=True))):
    data = payload.model_dump(exclude_none=True)
    hospital, doctors = _booking_context(payload.hospitalId, user)
    try:
        slot = normalize_slot(payload.slot)
        start = slot_start(hospital, payload.date, slot)
        if start <= datetime.now(timezone.utc):
            raise ValueError("Appointment must be in the future.")
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    with _booking_lock:
        if payload.id and any(a["id"] == payload.id for a in get_all_appointments(use_cache=False)):
            raise HTTPException(status_code=409, detail="Appointment ID already exists; use the status or assignment endpoint.")
        doctor = _check_capacity(hospital, doctors, payload.date, slot, payload.doctorId)
        data.update({"id": payload.id or f"apt-{uuid4().hex}", "hospitalId": hospital["id"],
                     "doctorId": doctor["id"] if doctor else None, "doctorName": doctor["name"] if doctor else None,
                     "slot": slot, "hospitalSlot": slot, "hospitalDate": payload.date,
                     "start_time": start.isoformat(),
                     "end_time": (start + timedelta(minutes=int(hospital.get("hours", {}).get("consultationSlotMinutes") or 30))).isoformat(),
                     "time": payload.time or slot, "patientId": payload.patientId or f"guest-{uuid4().hex}",
                     "patientPhone": payload.patientPhone or "", "chiefReason": payload.chiefReason or "",
                     "type": payload.type or "In-Person Hospital Visit",
                     "status": payload.status if doctor else "Pending"})
        save_appointment(data)
    await sync_appointment_to_supabase(data)
    return data


@router.put("/appointments/{appointment_id}/doctor", summary="Reception assigns an available doctor")
async def assign_appointment_doctor(appointment_id: str, payload: AppointmentDoctorAssignment,
                                    user: dict = Depends(require_permission("appointments.manage", allow_super_admin=True))):
    with _booking_lock:
        appointment = next((a for a in get_all_appointments(use_cache=False) if a["id"] == appointment_id), None)
        if not appointment:
            raise HTTPException(status_code=404, detail="Appointment not found.")
        hospital, doctors = _booking_context(appointment.get("hospitalId"), user)
        if appointment.get("status") in ("Cancelled", "Completed", "In Consultation") or appointment.get("calendarEventId"):
            raise HTTPException(status_code=409, detail="This appointment cannot be reassigned in its current state.")
        doctor = _check_capacity(hospital, doctors, appointment.get("hospitalDate") or appointment["date"],
                                 appointment.get("hospitalSlot") or appointment["slot"], payload.doctor_id, appointment_id)
        assert doctor is not None
        appointment.update({"doctorId": doctor["id"], "doctorName": doctor["name"], "status": "Confirmed"})
        start = slot_start(hospital, appointment.get("hospitalDate") or appointment["date"],
                           appointment.get("hospitalSlot") or appointment["slot"])
        appointment.setdefault("start_time", start.isoformat())
        appointment.setdefault("end_time", (start + timedelta(minutes=int(hospital.get("hours", {}).get("consultationSlotMinutes") or 30))).isoformat())
        save_appointment(appointment)
    await sync_appointment_to_supabase(appointment)
    return appointment


@router.get("/appointments/{appointment_id}/available-doctors", response_model=AvailableConsultationSlot,
            summary="Available reception assignments, excluding this reservation")
async def get_assignable_doctors(appointment_id: str, user: dict = Depends(require_permission("appointments.read", allow_super_admin=True))):
    appointments = get_all_appointments(use_cache=False)
    appointment = next((a for a in appointments if a["id"] == appointment_id), None)
    if not appointment:
        raise HTTPException(status_code=404, detail="Appointment not found.")
    hospital, doctors = _booking_context(appointment.get("hospitalId"), user)
    try:
        return slot_capacity(hospital, doctors, appointments, get_all_blocked_dates(),
                             appointment.get("hospitalDate") or appointment["date"],
                             appointment.get("hospitalSlot") or appointment["slot"], appointment_id)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.put("/appointments/{appointment_id}/status", summary="Update appointment status")
async def update_appointment_status_endpoint(
    appointment_id: str,
    payload: AppointmentStatusUpdate,
    user: dict[str, Any] = Depends(require_permission("appointments.manage", allow_super_admin=True)),
):
    if not settings.USE_MOCK_DATA:
        raise HTTPException(
            status_code=503,
            detail="Appointment status changes require durable, tenant-scoped scheduling storage.",
        )
    new_status = payload.status
    with _booking_lock:
        appointment = next((a for a in get_all_appointments(use_cache=False) if a["id"] == appointment_id), None)
        if not appointment:
            raise HTTPException(status_code=404, detail="Appointment not found.")
        hospital, doctors = _booking_context(appointment.get("hospitalId"), user)
        if new_status in ("In Consultation", "Completed", "Confirmed") and not appointment.get("doctorId"):
            raise HTTPException(status_code=409, detail="Assign a doctor before confirming or starting the consultation.")
        if appointment.get("status") == "Cancelled" and new_status != "Cancelled":
            _check_capacity(hospital, doctors, appointment.get("hospitalDate") or appointment["date"],
                            appointment.get("hospitalSlot") or appointment["slot"], appointment.get("doctorId"), appointment_id)
        local_updated = update_appointment_status(appointment_id, new_status)
    sb_updated = await update_appointment_status_in_supabase(appointment_id, new_status)
    if not sb_updated and not local_updated:
        raise HTTPException(status_code=404, detail="Appointment not found")
    return sb_updated or local_updated


@router.get("/blocked-dates", summary="List doctor blocked dates / leave")
async def list_blocked_dates_endpoint(
    request: Request, hospital_id: str | None = None,
    user: dict | None = Depends(get_current_user_optional),
):
    if not user or (
        user.get("role") != "super_admin"
        and "appointments.read" not in user.get("permissions", [])
        and user.get("role") != "admin"
    ):
        return []
    hospital, _ = _booking_context(hospital_id or getattr(request.state, "hospital_id", None), user)
    return [b for b in get_all_blocked_dates(use_cache=False)
            if (b.get("hospitalId") or "default") == hospital["id"]]


@router.post("/blocked-dates", summary="Save doctor blocked dates")
async def save_blocked_dates_endpoint(
    payload: list[BlockedCalendarDateRequest] = Body(..., min_length=1),
    user: dict[str, Any] = Depends(require_permission("appointments.manage", allow_super_admin=True)),
):
    with _booking_lock:
        existing = get_all_blocked_dates(use_cache=False)
        proposed = {b.get("id") or f"legacy-{index}": b for index, b in enumerate(existing)}
        prepared = []
        seen = set()
        for item in payload:
            hospital, doctors = _booking_context(item.hospitalId, user)
            if item.id and item.id in seen:
                raise HTTPException(status_code=422, detail="Duplicate calendar block ID in this request.")
            seen.add(item.id)
            if item.id in proposed:
                _booking_context(proposed[item.id].get("hospitalId") or "default", user)
            if item.doctorId and item.doctorId not in {d["id"] for d in doctors}:
                raise HTTPException(status_code=404, detail="Active doctor is not assigned to this hospital.")
            try:
                datetime.strptime(item.date, "%Y-%m-%d")
                slot_start(hospital, item.date, "00:00")
                data = item.model_dump(exclude_none=True)
                data["slots"] = [normalize_slot(slot) for slot in item.slots]
                if not item.allDay:
                    if not item.slots and (not item.startTime or not item.endTime):
                        raise ValueError("Select slots or provide a start/end time window.")
                    if item.startTime and item.endTime:
                        data["startTime"], data["endTime"] = normalize_slot(item.startTime), normalize_slot(item.endTime)
                        if not item.slots and data["endTime"] <= data["startTime"]:
                            raise ValueError("Block end time must be later than its start.")
                data["id"] = item.id or f"blk-{uuid4().hex}"
                data["createdAt"] = item.createdAt or datetime.now(timezone.utc).isoformat()
            except ValueError as exc:
                raise HTTPException(status_code=422, detail=str(exc)) from exc
            proposed[data["id"]] = data
            prepared.append((hospital, doctors, data))
        appointments = get_all_appointments(use_cache=False)
        checked_dates = set()
        for hospital, doctors, block in prepared:
            relevant = [a for a in appointments
                        if a.get("hospitalId") == hospital["id"]
                        and (a.get("hospitalDate") or a.get("date")) == block["date"]
                        and a.get("status") not in ("Cancelled", "No-Show")]
            for appointment in relevant:
                if appointment.get("doctorId") and (not block.get("doctorId") or block["doctorId"] == appointment["doctorId"]):
                    overlaps = block.get("allDay") is not False
                    if not overlaps and block.get("slots"):
                        overlaps = any(appointment_overlaps_slot(appointment, hospital, block["date"], slot) for slot in block["slots"])
                    elif not overlaps and block.get("startTime") and block.get("endTime"):
                        overlaps = appointment_overlaps_slot(appointment, hospital, block["date"], block["startTime"], block["endTime"])
                    if overlaps:
                        raise HTTPException(status_code=409, detail="Reschedule or cancel conflicting appointments before blocking this calendar.")
            scope = (hospital["id"], block["date"])
            if scope in checked_dates:
                continue
            checked_dates.add(scope)
            for slot in {slot for doctor in doctors for slot in operational_slots(hospital, doctor, block["date"])}:
                capacity = slot_capacity(hospital, doctors, appointments, list(proposed.values()), block["date"], slot)
                if capacity["reserved_count"] > len(capacity["remaining_doctor_ids"]):
                    raise HTTPException(status_code=409, detail="This block would leave reception reservations without an available doctor.")
        saved = save_blocked_dates(list(proposed.values()))
    hospital_ids = {item.hospitalId for item in payload}
    return [b for b in saved if b.get("hospitalId") in hospital_ids]


@router.delete("/blocked-dates/{block_id}", summary="Remove an assigned hospital's calendar block")
async def delete_blocked_date(block_id: str, user: dict = Depends(require_permission("appointments.manage", allow_super_admin=True))):
    with _booking_lock:
        blocks = get_all_blocked_dates(use_cache=False)
        block = next((b for b in blocks if b.get("id") == block_id), None)
        if not block:
            raise HTTPException(status_code=404, detail="Calendar block not found.")
        hospital, _ = _booking_context(block.get("hospitalId") or "default", user)
        saved = save_blocked_dates([b for b in blocks if b.get("id") != block_id])
    return [b for b in saved if b.get("hospitalId") == hospital["id"]]


@router.patch("/blocked-dates/{block_id}", summary="Update a calendar block's notice")
async def update_blocked_date(block_id: str, payload: BlockNoticeUpdate, user: dict = Depends(require_permission("appointments.manage", allow_super_admin=True))):
    with _booking_lock:
        blocks = get_all_blocked_dates(use_cache=False)
        block = next((b for b in blocks if b.get("id") == block_id), None)
        if not block:
            raise HTTPException(status_code=404, detail="Calendar block not found.")
        hospital, _ = _booking_context(block.get("hospitalId") or "default", user)
        block.update(payload.model_dump())
        saved = save_blocked_dates(blocks)
    return [b for b in saved if b.get("hospitalId") == hospital["id"]]
