"""
Authentication & User Request Schemas.
"""

from core.currency_utils import resolve_country_code
from pydantic import BaseModel, Field, field_validator


class LoginRequest(BaseModel):
    email: str = Field(..., example="user@example.com")
    password: str = Field(..., example="SecurePassword123!")
    hospital_id: str | None = Field(default=None, example="clinic-a")


class RegisterRequest(BaseModel):
    name: str = Field(..., example="Patient Name")
    first_name: str | None = Field(default=None, example="First")
    middle_name: str | None = Field(default=None, example="")
    last_name: str | None = Field(default=None, example="Last")
    email: str = Field(..., example="user@example.com")
    password: str = Field(..., min_length=6, example="Secret123!")
    role: str | None = Field(default="patient", example="patient")
    phone: str | None = Field(default=None, example="+1234567890")
    hospital_id: str | None = Field(default="default", example="default")
    countryCode: str | None = Field(default=None, min_length=2, max_length=2)

    @field_validator("countryCode")
    @classmethod
    def validate_country_code(cls, value: str | None) -> str | None:
        if value is None:
            return None
        code = resolve_country_code(value)
        if code is None:
            raise ValueError("Select a valid country code.")
        return code


class SendOtpRequest(BaseModel):
    email: str = Field(..., example="user@example.com")


class VerifyOtpRequest(BaseModel):
    email: str = Field(..., example="user@example.com")
    otp: str = Field(..., example="123456")


class GoogleAuthRequest(BaseModel):
    id_token: str | None = None
    email: str = Field(..., example="user@example.com")
    name: str = Field(default="Google User", example="Authenticated User")
    portal_intent: str = Field(default="patient", description="'admin' or 'patient'")
    hospital_id: str | None = Field(default="default", example="default")


class InviteUserRequest(BaseModel):
    name: str = Field(..., example="Dr. Jane Smith")
    email: str = Field(..., example="doctor@hospital.org")
    role: str = Field(default="patient", description="'patient', 'admin', or 'doctor'")
    hospital_id: str = Field(default="default", example="default")
    role_id: str | None = Field(default=None, example="role-id")
    phone: str | None = Field(default=None, example="+1234567890")
    send_notification: bool = Field(default=True, description="Send automated invite email")
    send_email: bool = Field(default=True, description="Send automated invite email")
    send_sms: bool = Field(default=True, description="Send automated invite SMS / WhatsApp")
    custom_message: str | None = Field(
        default=None,
        description="Custom message from the hospital or clinic administrator to be included in the invitation",
        example="Welcome to our healthcare family! Please activate your portal access.",
    )


class VerifyInviteRequest(BaseModel):
    token: str = Field(..., example="inv_abc123456")
    password: str = Field(..., min_length=8, example="NewPassword123!")


class VerifyMfaRequest(BaseModel):
    code: str = Field(..., min_length=6, max_length=6, pattern=r"^\d{6}$")


class AcceptGoogleInviteRequest(BaseModel):
    token: str = Field(..., example="inv_abc123456")
    email: str = Field(..., example="patient@gmail.com")
    name: str = Field(default="Google Patient", example="Google Patient")
