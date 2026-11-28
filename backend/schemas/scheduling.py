"""
Scheduling & Appointment Request Schemas.
"""

from typing import Literal

from pydantic import BaseModel, Field, StrictBool


class AppointmentStatusUpdate(BaseModel):
    status: Literal["Confirmed", "Pending", "Cancelled", "Completed", "No-Show", "In Consultation"]


class AppointmentDoctorAssignment(BaseModel):
    doctor_id: str = Field(..., min_length=1)


class BlockedCalendarDateRequest(BaseModel):
    id: str | None = None
    hospitalId: str = Field(..., min_length=1)
    doctorId: str | None = None
    date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    reason: str = Field(..., min_length=1)
    type: Literal["ooo", "holiday", "leave"] = "ooo"
    allDay: bool = True
    startTime: str | None = None
    endTime: str | None = None
    slots: list[str] = Field(default_factory=list)
    createdAt: str | None = None


class BlockNoticeUpdate(BaseModel):
    reason: str = Field(..., min_length=1)
    type: Literal["ooo", "holiday", "leave"]


class AvailableConsultationSlot(BaseModel):
    date: str
    slot: str
    start_time: str
    available_doctor_ids: list[str]
    available_capacity: int


class SchedulingAvailabilityResponse(BaseModel):
    hospital_id: str
    slots: list[AvailableConsultationSlot]


class DirectAppointmentCreateRequest(BaseModel):
    id: str | None = None
    hospitalId: str | None = None
    doctorId: str | None = None
    patientId: str | None = None
    patientName: str = Field(..., min_length=1)
    patientEmail: str = Field(..., min_length=3)
    patientPhone: str | None = None
    date: str = Field(..., min_length=4)
    slot: str = Field(..., min_length=1)
    time: str | None = None
    type: str | None = None
    status: Literal["Confirmed", "Pending", "Cancelled", "Completed", "No-Show"] = "Confirmed"
    chiefReason: str | None = None
    description: str | None = None
    notes: str | None = None


class BookingPolicyAcceptance(BaseModel):
    version: str = Field(..., min_length=64, max_length=64)
    terms_accepted: StrictBool
    privacy_accepted: StrictBool


class BookAppointmentRequest(BaseModel):
    user_email: str = Field(..., example="patient@example.com")
    user_name: str = Field(..., example="Patient Name")
    user_phone: str | None = Field(default=None, example="+1234567890")
    start_time: str = Field(..., example="2026-11-05T10:00:00")
    end_time: str = Field(..., example="2026-11-05T10:30:00")
    summary: str | None = Field(default=None, example="Clinical Consultation")
    description: str | None = Field(default=None, example="Clinical consultation review")
    calendar_id: str | None = Field(default=None, example="primary")
    hospital_id: str | None = Field(default=None, example="default", description="Hospital / Tenant ID")
    doctor_id: str | None = Field(default=None, example="doc-001", description="Doctor ID in hospital roster")
    continuity_status: str | None = Field(default=None, description="Continuity tag: Continuing Care, Transferred, New")
    hospital_date: str | None = Field(default=None, description="Doctor/Hospital date in facility local timezone")
    hospital_slot: str | None = Field(
        default=None, description="Doctor/Hospital time slot in facility local timezone (24h format)"
    )
    user_date: str | None = Field(default=None, description="Patient date in patient local timezone")
    user_time: str | None = Field(default=None, description="Patient time in patient local timezone")
    user_timezone: str | None = Field(default=None, description="Patient local IANA timezone e.g. America/New_York")
    consultation_type: str | None = Field(default=None, description="Consultation type e.g. Online Tele-Consultation")
    policy_acceptance: BookingPolicyAcceptance | None = None


class DoctorSummary(BaseModel):
    id: str
    name: str
    short_name: str | None = None
    title: str | None = None
    qualifications: str | None = None
    specialties: list[str] = Field(default_factory=list)
    avatar_url: str | None = None
    is_active: bool = True
    calendar_id: str | None = None
    is_primary: bool = False
    consultation_fee: float | None = None
    availability: dict = Field(default_factory=dict)


class ContinuityPreferenceResponse(BaseModel):
    is_returning_patient: bool
    status: str  # "new_patient", "preferred_doctor_available", "doctor_unavailable_on_date", "doctor_inactive"
    message: str
    last_visit_date: str | None = None
    preferred_doctor: DoctorSummary | None = None
    previous_doctor_name: str | None = None
    recommended_alternate: DoctorSummary | None = None
    next_available_date: str | None = None
    case_transfer_required: bool = False
    hospital_doctors: list[DoctorSummary] = Field(default_factory=list)
