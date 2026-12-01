"""
Authentication Route Handlers.
Handles user registration, login, JWT token issuance, and OTP verification.
"""

from core.config import settings
from core.dependencies import limiter
from core.security import create_access_token, ensure_token_active, get_current_user, require_admin_role, revoke_token, verify_access_token
from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response, status
from schemas.auth import (
    AcceptGoogleInviteRequest,
    GoogleAuthRequest,
    InviteUserRequest,
    LoginRequest,
    RegisterRequest,
    SendOtpRequest,
    VerifyInviteRequest,
    VerifyMfaRequest,
    VerifyOtpRequest,
)
from services.auth_service import (
    accept_user_invite,
    accept_user_invite_with_google,
    authenticate_or_register_google_user,
    authenticate_user,
    create_user_invite,
    generate_otp,
    register_user,
    verify_otp_code,
)
from services.hospital_service import get_all_hospitals, get_hospital
from services.notification_service import send_user_invite_notification
from services.team_service import (
    TeamServiceError,
    authenticate_database_user,
    claim_invitation,
    create_invitation,
    create_invited_user_session,
    revoke_session_token,
    verify_mfa_challenge,
)

router = APIRouter(prefix="/auth", tags=["Authentication & Identity"])


@router.get("/session", summary="Get verified session identity")
async def session_endpoint(response: Response, user: dict = Depends(get_current_user)):
    user_id = user.get("id") or user.get("sub")
    name = user.get("name")
    email = user.get("email")
    role = user.get("role")
    if (
        not all(isinstance(value, str) and value.strip() for value in (user_id, name, email))
        or role not in ("patient", "admin", "staff", "super_admin")
    ):
        raise HTTPException(status_code=401, detail="Invalid session identity.")
    initials = user.get("initials")
    if not isinstance(initials, str) or not initials.strip():
        initials = "".join(part[0] for part in name.split()[:2]).upper()
    profile = {"id": user_id, "name": name, "email": email, "role": role, "initials": initials}
    for key in ("hospital_id", "tenant_role", "tenant_role_id", "phone", "assigned_doctor_id", "assigned_doctor_name"):
        if isinstance(user.get(key), str):
            profile[key] = user[key]
    if isinstance(user.get("permissions"), list) and all(isinstance(value, str) for value in user["permissions"]):
        profile["permissions"] = user["permissions"]
    if isinstance(user.get("mfa_enabled"), bool):
        profile["mfa_enabled"] = user["mfa_enabled"]
    response.headers["Cache-Control"] = "no-store"
    return {"profile": profile}


@router.post("/login", summary="Validate user email and password")
@limiter.limit(settings.RATE_LIMIT_AUTH)
async def login_user_endpoint(request: Request, req: LoginRequest):
    """
    Validates email format, verifies salted PBKDF2 hash, returns JWT token + profile.
    """
    try:
        if not settings.USE_MOCK_DATA:
            return await authenticate_database_user(req.email, req.password, req.hospital_id)
        profile, token = authenticate_user(req.email, req.password)
        return {
            "status": "success",
            "token": token,
            "profile": profile,
        }
    except ValueError as ve:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(ve))
    except TeamServiceError:
        raise HTTPException(status_code=503, detail="Authentication storage is unavailable.")


@router.post("/admin-login", summary="Dedicated Doctor Practice Console Administrator Login")
@limiter.limit(settings.RATE_LIMIT_AUTH)
async def admin_login_endpoint(request: Request, req: LoginRequest):
    """
    Authenticates doctor / administrative staff only. Prevents patients from accessing Practice Console.
    """
    try:
        if settings.USE_MOCK_DATA:
            profile, token = authenticate_user(req.email, req.password)
            result = {"status": "success", "token": token, "profile": profile}
        else:
            result = await authenticate_database_user(req.email, req.password, req.hospital_id)
            profile = result["profile"]
        if profile.get("role") not in ("admin", "super_admin"):
            hospital = get_hospital(profile.get("hospital_id"))
            facility_type = hospital.get("facilityType", "hospital")
            facility_label = "Clinic" if facility_type == "clinic" else "Hospital"
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Access Denied: This portal requires verified {facility_label.lower()} administrative credentials.",
            )
        return {**result, "portal": "admin_console"}
    except ValueError as ve:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(ve))
    except TeamServiceError:
        raise HTTPException(status_code=503, detail="Authentication storage is unavailable.")


@router.post("/google", summary="Google OAuth Authentication (Scoped for Admin vs Patient)")
@limiter.limit(settings.RATE_LIMIT_AUTH)
async def google_auth_endpoint(request: Request, req: GoogleAuthRequest):
    """
    Authenticates or provisions user via Google Identity without requiring password creation.
    Admin privileges are strictly granted ONLY to pre-authorized hospital doctor emails.
    """
    if not settings.USE_MOCK_DATA:
        raise HTTPException(status_code=503, detail="Google sign-in is unavailable until database-backed identity verification is configured.")
    try:
        profile, token, assigned_role = authenticate_or_register_google_user(
            email=req.email,
            name=req.name,
            portal_intent=req.portal_intent,
            hospital_id=req.hospital_id,
            id_token=req.id_token,
        )
        return {
            "status": "success",
            "role": assigned_role,
            "token": token,
            "profile": profile,
        }
    except ValueError as ve:
        err_msg = str(ve)
        status_code = status.HTTP_403_FORBIDDEN if "Access Denied" in err_msg else status.HTTP_400_BAD_REQUEST
        raise HTTPException(status_code=status_code, detail=err_msg)


@router.post("/register", summary="Register user with email validation and secure password hash")
@limiter.limit(settings.RATE_LIMIT_AUTH)
async def register_user_endpoint(request: Request, req: RegisterRequest):
    """
    Registers a new patient account with RFC-compliant email checks and PBKDF2 encryption.
    STRICT SECURITY: Public registration is strictly forbidden from creating administrative or super_admin accounts.
    """
    if not settings.USE_MOCK_DATA:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Registration is unavailable until email, phone, and MFA verification are configured.",
        )
    if req.role and req.role.strip().lower() in ("admin", "super_admin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Security Violation: Administrative accounts cannot be registered publicly. They must be provisioned internally.",
        )

    try:
        h_id = req.hospital_id or getattr(settings, "DEFAULT_HOSPITAL_ID", "default")
        profile, token = register_user(
            name=req.name,
            first_name=req.first_name,
            middle_name=req.middle_name,
            last_name=req.last_name,
            email=req.email,
            password=req.password,
            role="patient",
            phone=req.phone,
            hospital_id=h_id,
            country_code=req.countryCode.upper() if req.countryCode else None,
        )
        hospital = get_hospital(h_id)
        h_name = hospital.get("name", settings.HOSPITAL_NAME)
        facility_type = hospital.get("facilityType", "hospital")
        facility_label = "Clinic" if facility_type == "clinic" else "Hospital"
        return {
            "status": "success",
            "message": f"Welcome to {h_name}. Your {facility_label.lower()} patient account has been registered successfully.",
            "token": token,
            "profile": profile,
        }
    except ValueError as ve:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(ve))


@router.post("/send-otp", summary="Send 6-digit verification code to email")
@limiter.limit(settings.RATE_LIMIT_AUTH)
async def send_otp_endpoint(request: Request, req: SendOtpRequest):
    """
    Generates and records a 6-digit OTP code for email verification (valid 10 mins).
    """
    if not settings.USE_MOCK_DATA:
        raise HTTPException(status_code=503, detail="Email verification delivery is not configured.")
    try:
        _otp = generate_otp(req.email)
        return {
            "status": "simulated",
            "message": "Demo verification code generated; no message was delivered.",
            "expires_in_seconds": 600,
        }
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))


@router.post("/verify-otp", summary="Verify 6-digit email code")
@limiter.limit(settings.RATE_LIMIT_AUTH)
async def verify_otp_endpoint(request: Request, req: VerifyOtpRequest):
    """
    Validates a generated 6-digit OTP in mock mode.
    """
    if not settings.USE_MOCK_DATA:
        raise HTTPException(status_code=503, detail="Email verification is not configured.")
    try:
        is_valid = verify_otp_code(req.email, req.otp)
        return {"valid": is_valid}
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))


@router.post("/invite", summary="Generate onboarding invite link (Admin only)")
async def invite_user_endpoint(
    req: InviteUserRequest,
    current_user: dict = Depends(require_admin_role),
):
    """Admin / Super Admin: Creates secure onboarding invite token for doctors, staff, or patients."""
    if req.role not in ("patient", "admin", "doctor", "staff"):
        raise HTTPException(status_code=403, detail="This role cannot be invited through this endpoint.")
    hospital_id = req.hospital_id.strip().lower()
    if current_user.get("role") != "super_admin":
        assigned = current_user.get("hospital_id")
        if not isinstance(assigned, str) or not hospital_id or assigned.strip().lower() != hospital_id:
            raise HTTPException(status_code=403, detail="Admin is not assigned to this hospital.")
    hospital = next(
        (item for item in get_all_hospitals() if str(item.get("id", "")).lower() == hospital_id),
        None,
    )
    if not hospital:
        raise HTTPException(status_code=404, detail="Hospital not found.")
    try:
        h_name = hospital.get("name", settings.HOSPITAL_NAME)
        facility_type = hospital.get("facilityType", "hospital")
        facility_label = "Clinic" if facility_type == "clinic" else "Hospital"

        if not settings.USE_MOCK_DATA:
            if req.role == "patient":
                raise HTTPException(status_code=503, detail="Patient account onboarding is not configured.")
            if not req.role_id:
                raise HTTPException(status_code=422, detail="Select a tenant role for this team member.")
            if not req.send_email:
                raise HTTPException(
                    status_code=422,
                    detail="Email delivery is required to verify the invited email address.",
                )
            invite_record, invite_token = await create_invitation(
                hospital_id=hospital_id,
                role_id=req.role_id,
                email=req.email,
                name=req.name,
                phone=req.phone,
                created_by=current_user.get("id") or current_user.get("email"),
            )
            invite_url = f"{settings.FRONTEND_URL}/join?token={invite_token}"
            delivery_res = await send_user_invite_notification(
                email=req.email,
                name=req.name,
                role=invite_record.get("role_key", req.role),
                hospital_id=hospital_id,
                invite_url=invite_url,
                phone=req.phone,
                custom_message=req.custom_message,
                send_email=req.send_email if hasattr(req, "send_email") else req.send_notification,
                send_sms=req.send_sms if hasattr(req, "send_sms") else bool(req.phone),
            )
            email_status = (delivery_res.get("email") or {}).get("status")
            if email_status not in {"sent", "mock_delivered"}:
                raise HTTPException(
                    status_code=status.HTTP_502_BAD_GATEWAY,
                    detail="The invitation was created, but delivery failed. Re-send it after checking the configured notification provider.",
                )
            return {
                "status": "success",
                "message": f"Invitation for {req.name} to join {h_name} ({facility_label}) was sent.",
                "invite": {"id": invite_record["id"], "email": invite_record["email"]},
                "invite_url": None,
                "delivery": delivery_res,
            }

        if req.role == "doctor":
            raise HTTPException(status_code=503, detail="Separate doctor accounts are not configured.")
        invite = create_user_invite(
            email=req.email,
            name=req.name,
            role=req.role,
            hospital_id=hospital_id,
            phone=req.phone,
            created_by=current_user.get("email", "admin"),
        )
        invite_url = f"{settings.FRONTEND_URL}/join?token={invite['token']}"
        invite["invite_url"] = invite_url

        # Dispatches tenant-customized dynamic email and SMS / WhatsApp notifications
        delivery_res = await send_user_invite_notification(
            email=req.email,
            name=req.name,
            role=req.role,
            hospital_id=req.hospital_id,
            invite_url=invite_url,
            phone=req.phone,
            custom_message=req.custom_message,
            send_email=req.send_email if hasattr(req, "send_email") else req.send_notification,
            send_sms=req.send_sms if hasattr(req, "send_sms") else bool(req.phone),
        )

        return {
            "status": "success",
            "message": f"Invitation for {req.name} to join {h_name} ({facility_label}) created; check delivery status.",
            "invite": invite,
            "invite_url": invite_url,
            "delivery": delivery_res,
        }
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))
    except TeamServiceError:
        raise HTTPException(status_code=503, detail="Tenant invitation storage is unavailable.")


@router.post("/accept-invite", summary="Accept invite and establish credentials")
async def accept_invite_endpoint(req: VerifyInviteRequest):
    """Claims an invite token, registers user password, and returns authenticated JWT session."""
    if not settings.USE_MOCK_DATA:
        try:
            claim, secret, uri = await claim_invitation(req.token, req.password)
            profile, setup_token, secret, uri = create_invited_user_session(claim, totp_secret=secret)
            return {
                "status": "mfa_setup_required",
                "message": "Invitation accepted. Configure Microsoft Authenticator or another TOTP app to finish account activation.",
                "mfa_setup_token": setup_token,
                "authenticator_secret": secret,
                "authenticator_uri": uri,
                "profile": profile,
            }
        except ValueError as ve:
            raise HTTPException(status_code=400, detail=str(ve))
        except TeamServiceError:
            raise HTTPException(status_code=503, detail="Invitation storage is unavailable.")
    try:
        profile, token = accept_user_invite(token=req.token, password=req.password)
        hospital = get_hospital(profile.get("hospital_id"))
        h_name = hospital.get("name", settings.HOSPITAL_NAME)
        return {
            "status": "success",
            "message": f"Invite accepted. Welcome to {h_name}!",
            "token": token,
            "profile": profile,
        }
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))


@router.post("/mfa/verify", summary="Complete authenticator setup or verify a login challenge")
@limiter.limit(settings.RATE_LIMIT_AUTH)
async def verify_mfa_endpoint(
    request: Request,
    req: VerifyMfaRequest,
    authorization: str | None = Header(None),
):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="A valid MFA challenge is required.")
    challenge = verify_access_token(authorization.split("Bearer ", 1)[1].strip())
    if not challenge or not challenge.get("mfa_pending"):
        raise HTTPException(status_code=401, detail="The MFA challenge is invalid or expired.")
    await ensure_token_active(challenge)
    try:
        profile, token = await verify_mfa_challenge(challenge, req.code)
        if not settings.USE_MOCK_DATA and not await revoke_session_token(challenge, "token"):
            raise HTTPException(status_code=401, detail="The MFA challenge has already been used.")
        return {"status": "success", "token": token, "profile": profile}
    except ValueError as ve:
        raise HTTPException(status_code=401, detail=str(ve))
    except TeamServiceError:
        raise HTTPException(status_code=503, detail="Authenticator verification is temporarily unavailable.")


@router.post("/accept-invite-google", summary="Accept invite instantly using Google Authentication (Passwordless)")
async def accept_invite_google_endpoint(req: AcceptGoogleInviteRequest):
    """Claims an invite token via Google OAuth with zero password creation."""
    if not settings.USE_MOCK_DATA:
        raise HTTPException(status_code=503, detail="Google invitation activation is not configured.")
    try:
        profile, token = accept_user_invite_with_google(
            token=req.token,
            email=req.email,
            name=req.name,
        )
        hospital = get_hospital(profile.get("hospital_id"))
        h_name = hospital.get("name", settings.HOSPITAL_NAME)
        return {
            "status": "success",
            "message": f"Invite claimed with Google. Welcome to {h_name}!",
            "token": token,
            "profile": profile,
        }
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))


@router.post("/logout", summary="Logout current session and revoke access token")
async def logout_endpoint(authorization: str | None = Header(None)):
    """Revokes the current bearer token by invalidating its JTI in the token blocklist."""
    if not authorization or not authorization.startswith("Bearer "):
        return {"status": "success", "message": "Logged out"}
    token = authorization.split("Bearer ", 1)[1].strip()
    payload = verify_access_token(token)
    if not payload:
        return {"status": "success", "message": "Logged out"}
    if settings.USE_MOCK_DATA:
        revoke_token(payload["jti"], payload["exp"])
    else:
        try:
            await revoke_session_token(payload, "session")
        except ValueError as exc:
            raise HTTPException(status_code=401, detail="Invalid session identifier.") from exc
        except TeamServiceError as exc:
            raise HTTPException(status_code=503, detail="Authentication storage is unavailable.") from exc
    return {"status": "success", "message": "Session revoked successfully"}


@router.post("/refresh", summary="Refresh active JWT session and rotate token")
async def refresh_token_endpoint(authorization: str | None = Header(None)):
    """
    Refreshes an active JWT session.
    Validates current token, issues a fresh rotated token, and invalidates the previous token's JTI.
    """
    payload = await get_current_user(authorization)

    # Invalidate the previous token via token rotation
    if settings.USE_MOCK_DATA:
        revoke_token(payload["jti"], payload["exp"])
    else:
        try:
            if not await revoke_session_token(payload, "token"):
                raise HTTPException(status_code=401, detail="The session token has already been used.")
        except ValueError as exc:
            raise HTTPException(status_code=401, detail="Invalid session token.") from exc
        except TeamServiceError as exc:
            raise HTTPException(status_code=503, detail="Authentication storage is unavailable.") from exc

    # Issue a fresh token retaining user claims
    clean_claims = {k: v for k, v in payload.items() if k not in ("exp", "jti", "iss", "aud")}
    if settings.USE_MOCK_DATA:
        new_token = create_access_token(clean_claims)
    else:
        new_token = create_access_token(clean_claims, expires_minutes=30)
    return {
        "status": "success",
        "token": new_token,
        "token_type": "Bearer",
    }
