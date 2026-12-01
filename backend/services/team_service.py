"""PostgreSQL-backed tenant roles, memberships, and invitations."""

import hashlib
import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx
from core.config import settings
from core.security import create_access_token, hash_password, verify_password
from core.totp import (
    authenticator_uri,
    decrypt_totp_secret,
    encrypt_totp_secret,
    generate_totp_secret,
    verify_totp,
)
from services.hospital_service import get_hospital
from services.supabase_service import get_headers, get_rest_url
from shared.http_pool import get_client

SUPPORTED_PERMISSIONS = {
    "team.read",
    "team.manage",
    "roles.manage",
    "doctors.read",
    "doctors.manage",
    "patients.read",
    "patients.demographics.manage",
    "clinical.records.read",
    "clinical.records.manage",
    "appointments.read",
    "appointments.manage",
    "billing.read",
    "billing.manage",
    "billing.currency.override",
    "inventory.read",
    "inventory.manage",
    "orders.read",
    "orders.manage",
}

DEFAULT_TENANT_ROLES = (
    {
        "role_key": "tenant_admin",
        "name": "Tenant Admin",
        "permissions": sorted(SUPPORTED_PERMISSIONS),
        "is_system": True,
    },
    {
        "role_key": "doctor",
        "name": "Doctor",
        "permissions": [
            "appointments.manage",
            "appointments.read",
            "clinical.records.manage",
            "clinical.records.read",
            "doctors.read",
            "patients.read",
        ],
        "is_system": True,
    },
    {
        "role_key": "clinical_staff",
        "name": "Clinical Staff",
        "permissions": [
            "appointments.read",
            "clinical.records.read",
            "doctors.read",
            "patients.read",
        ],
        "is_system": True,
    },
    {
        "role_key": "receptionist",
        "name": "Receptionist",
        "permissions": [
            "appointments.manage",
            "appointments.read",
            "doctors.read",
            "patients.demographics.manage",
            "patients.read",
        ],
        "is_system": True,
    },
    {
        "role_key": "billing_staff",
        "name": "Billing Staff",
        "permissions": ["billing.manage", "billing.read"],
        "is_system": True,
    },
    {
        "role_key": "pharmacy_staff",
        "name": "Pharmacy Staff",
        "permissions": [
            "inventory.manage",
            "inventory.read",
            "orders.manage",
            "orders.read",
        ],
        "is_system": True,
    },
)


class TeamServiceError(RuntimeError):
    """Raised when the PostgreSQL tenant-team API cannot complete an operation."""

    def __init__(self, message: str, *, status_code: int | None = None):
        super().__init__(message)
        self.status_code = status_code


async def _request(
    method: str,
    path: str,
    *,
    params: dict[str, str] | None = None,
    payload: dict[str, Any] | None = None,
    prefer: str | None = None,
) -> Any:
    client = await get_client()
    headers = get_headers()
    if prefer:
        headers["Prefer"] = prefer
    try:
        response = await client.request(
            method,
            f"{get_rest_url()}/{path}",
            params=params,
            json=payload,
            headers=headers,
            timeout=8.0,
        )
    except httpx.RequestError as exc:
        raise TeamServiceError("Tenant team storage is unavailable.") from exc
    if not response.is_success:
        try:
            error_body = response.json()
            detail = (error_body.get("message") or error_body.get("details")) if isinstance(error_body, dict) else None
        except ValueError:
            detail = response.text[:300]
        raise TeamServiceError(
            f"Tenant team storage returned HTTP {response.status_code}: {detail or 'request failed'}",
            status_code=response.status_code,
        )
    if response.status_code == 204 or not response.content:
        return None
    try:
        return response.json()
    except ValueError as exc:
        raise TeamServiceError("Tenant team storage returned an invalid response.") from exc


def _revocation_hash(claims: dict[str, Any], revocation_type: str) -> str:
    value = claims.get("jti") if revocation_type == "token" else claims.get("sid", claims.get("jti"))
    if not isinstance(value, str) or not value:
        raise ValueError("Invalid session identifier.")
    return hashlib.sha256(f"{revocation_type}:{value}".encode()).hexdigest()


async def is_session_token_revoked(claims: dict[str, Any]) -> bool:
    hashes = [_revocation_hash(claims, kind) for kind in ("token", "session")]
    rows = await _request(
        "GET",
        "auth_token_revocations",
        params={"token_hash": f"in.({','.join(hashes)})", "select": "token_hash"},
    )
    if not isinstance(rows, list) or not all(
        isinstance(row, dict) and row.get("token_hash") in hashes for row in rows
    ):
        raise TeamServiceError("Authentication storage returned invalid revocations.")
    return bool(rows)


async def revoke_session_token(claims: dict[str, Any], revocation_type: str) -> bool:
    if revocation_type not in ("token", "session"):
        raise ValueError("Invalid revocation type.")
    token_hash = _revocation_hash(claims, revocation_type)
    expires_at = claims.get("exp")
    if revocation_type == "token" and (isinstance(expires_at, bool) or not isinstance(expires_at, int)):
        raise ValueError("Invalid token expiration.")
    rows = await _request(
        "POST",
        "auth_token_revocations",
        params={"on_conflict": "token_hash"},
        payload={
            "token_hash": token_hash,
            "revocation_type": revocation_type,
            "expires_at": expires_at if revocation_type == "token" else None,
        },
        prefer="resolution=ignore-duplicates,return=representation",
    )
    if not isinstance(rows, list) or len(rows) > 1 or any(
        not isinstance(row, dict) or row.get("token_hash") != token_hash for row in rows
    ):
        raise TeamServiceError("Authentication storage returned an invalid revocation result.")
    return bool(rows)


async def ensure_tenant_persisted(hospital_id: str) -> dict[str, Any]:
    """Synchronizes the current tenant profile to PostgreSQL before creating tenant-owned rows."""
    hospital = get_hospital(hospital_id)
    persisted = await _request("GET", "hospitals", params={"id": f"eq.{hospital_id}", "select": "id"})
    record = {
        "id": hospital["id"],
        "slug": hospital.get("slug") or hospital["id"],
        "name": hospital.get("name", hospital["id"]),
        "short_name": hospital.get("shortName"),
        "tagline": hospital.get("tagline"),
        "domain": hospital.get("domain"),
        "subdomains": hospital.get("subdomains") or [],
        "currency": hospital.get("currency") or "INR",
        "currency_symbol": hospital.get("currencySymbol") or "₹",
        "contact": hospital.get("contact") or {},
        "branding": hospital.get("branding") or {},
        "features": hospital.get("features") or {},
        "hours": hospital.get("hours") or {},
        "legal": hospital.get("legal") or {},
        "logistics": hospital.get("logistics") or {},
        "is_active": hospital.get("isActive", True),
    }
    if persisted:
        await _request("PATCH", "hospitals", params={"id": f"eq.{hospital_id}"}, payload=record)
    else:
        await _request("POST", "hospitals", payload=record)
    return hospital


async def ensure_default_roles(hospital_id: str) -> list[dict[str, Any]]:
    await ensure_tenant_persisted(hospital_id)
    existing = await _request(
        "GET",
        "tenant_roles",
        params={"hospital_id": f"eq.{hospital_id}", "select": "id,role_key"},
    )
    existing_keys = {role["role_key"] for role in existing if isinstance(role, dict)}
    for role in DEFAULT_TENANT_ROLES:
        if role["role_key"] in existing_keys:
            await _request(
                "PATCH",
                "tenant_roles",
                params={
                    "hospital_id": f"eq.{hospital_id}",
                    "role_key": f"eq.{role['role_key']}",
                },
                payload={"name": role["name"], "permissions": role["permissions"], "is_system": True},
            )
        else:
            await _request(
                "POST",
                "tenant_roles",
                payload={"hospital_id": hospital_id, **role},
                prefer="resolution=ignore-duplicates,return=minimal",
            )
    roles = await _request(
        "GET",
        "tenant_roles",
        params={"hospital_id": f"eq.{hospital_id}", "select": "*", "order": "name"},
    )
    return roles if isinstance(roles, list) else []


async def list_roles(hospital_id: str) -> list[dict[str, Any]]:
    return await ensure_default_roles(hospital_id)


async def create_role(
    hospital_id: str,
    name: str,
    permissions: list[str],
    created_by: str | None,
) -> dict[str, Any]:
    clean_name = name.strip()
    if len(clean_name) < 2 or len(clean_name) > 80:
        raise ValueError("Role name must be between 2 and 80 characters.")
    if not permissions or len(set(permissions)) != len(permissions):
        raise ValueError("Choose at least one unique permission.")
    unknown = set(permissions) - SUPPORTED_PERMISSIONS
    if unknown:
        raise ValueError(f"Unsupported role permission: {sorted(unknown)[0]}")

    await ensure_default_roles(hospital_id)
    role_key = re.sub(r"[^a-z0-9]+", "_", clean_name.lower()).strip("_")
    if not role_key or role_key in {role["role_key"] for role in DEFAULT_TENANT_ROLES}:
        raise ValueError("That role name is reserved.")
    if any(role.get("role_key") == role_key for role in await list_roles(hospital_id)):
        raise ValueError("A role with that name already exists.")
    rows = await _request(
        "POST",
        "tenant_roles",
        payload={
            "hospital_id": hospital_id,
            "role_key": role_key,
            "name": clean_name,
            "permissions": sorted(set(permissions)),
            "is_system": False,
            "created_by": created_by,
        },
    )
    if not isinstance(rows, list) or not rows:
        raise TeamServiceError("The new role was not returned by the database.")
    return rows[0]


async def list_members(hospital_id: str) -> list[dict[str, Any]]:
    await ensure_default_roles(hospital_id)
    rows = await _request(
        "GET",
        "tenant_memberships",
        params={
            "hospital_id": f"eq.{hospital_id}",
            "select": "id,user_id,hospital_id,role_id,status,created_at,clinic_users(id,email,name,phone),tenant_roles(id,role_key,name,permissions)",
            "order": "created_at.asc",
        },
    )
    return rows if isinstance(rows, list) else []


async def list_invitations(hospital_id: str) -> list[dict[str, Any]]:
    await ensure_default_roles(hospital_id)
    rows = await _request(
        "GET",
        "tenant_invitations",
        params={
            "hospital_id": f"eq.{hospital_id}",
            "select": "id,email,name,phone,role_id,created_by,created_at,expires_at,accepted_at,revoked_at,tenant_roles(role_key,name)",
            "order": "created_at.desc",
        },
    )
    return rows if isinstance(rows, list) else []


async def revoke_invitation(hospital_id: str, invitation_id: str) -> None:
    rows = await _request(
        "PATCH",
        "tenant_invitations",
        params={
            "id": f"eq.{invitation_id}",
            "hospital_id": f"eq.{hospital_id}",
            "accepted_at": "is.null",
            "revoked_at": "is.null",
            "select": "id",
        },
        payload={"revoked_at": datetime.now(timezone.utc).isoformat()},
    )
    if not isinstance(rows, list) or not rows:
        raise ValueError("The invitation is no longer active.")


async def create_invitation(
    hospital_id: str,
    role_id: str,
    email: str,
    name: str,
    phone: str | None,
    created_by: str | None,
) -> tuple[dict[str, Any], str]:
    clean_email = email.strip().lower()
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", clean_email):
        raise ValueError("Enter a valid email address.")
    if len(name.strip()) < 2:
        raise ValueError("Name must be at least 2 characters.")

    roles = await _request(
        "GET",
        "tenant_roles",
        params={
            "id": f"eq.{role_id}",
            "hospital_id": f"eq.{hospital_id}",
            "select": "id,role_key,name",
        },
    )
    if not roles:
        raise ValueError("The selected role does not belong to this partner.")
    existing_accounts = await _request(
        "GET",
        "clinic_users",
        params={"email": f"eq.{clean_email}", "select": "id", "limit": "1"},
    )
    if existing_accounts:
        raise ValueError("This email already has an account; account linking must be completed before inviting it.")

    token = f"inv_{secrets.token_urlsafe(32)}"
    invite = {
        "email": clean_email,
        "name": name.strip(),
        "phone": phone or None,
        "hospital_id": hospital_id,
        "role_id": role_id,
        "token_hash": hashlib.sha256(token.encode("utf-8")).hexdigest(),
        "created_by": created_by,
        "expires_at": (datetime.now(timezone.utc) + timedelta(days=7)).isoformat(),
    }
    rows = await _request("POST", "tenant_invitations", payload=invite)
    if not isinstance(rows, list) or not rows:
        raise TeamServiceError("The invitation was not returned by the database.")
    return {**rows[0], "role_key": roles[0]["role_key"], "role_name": roles[0]["name"]}, token


def create_invited_user_session(
    claim: dict[str, Any],
    *,
    totp_secret: str,
) -> tuple[dict[str, Any], str, str, str]:
    permissions = claim.get("permissions") or []
    role_key = str(claim.get("role_key") or "")
    role = "admin" if role_key == "tenant_admin" else "staff"
    name = str(claim["name"])
    profile = {
        "id": claim["user_id"],
        "sub": claim["user_id"],
        "name": name,
        "initials": "".join(part[0] for part in name.split()[:2]).upper(),
        "email": claim["email"],
        "phone": claim.get("phone") or "",
        "role": role,
        "tenant_role": role_key,
        "tenant_role_id": claim["role_id"],
        "permissions": permissions,
        "hospital_id": claim["hospital_id"],
        "mfa_setup_required": True,
    }
    token = create_access_token(
        {**profile, "mfa_pending": True, "purpose": "mfa_setup"},
        expires_minutes=15,
    )
    return profile, token, totp_secret, authenticator_uri(totp_secret, profile["email"])


async def claim_invitation(token: str, password: str) -> tuple[dict[str, Any], str, str]:
    if len(password) < 8:
        raise ValueError("Password must be at least 8 characters.")
    password_hash, password_salt = hash_password(password)
    totp_secret = generate_totp_secret()
    encrypted_secret = encrypt_totp_secret(totp_secret, settings.MFA_ENCRYPTION_KEY)
    try:
        result = await _request(
            "POST",
            "rpc/claim_tenant_invitation",
            payload={
                "p_token_hash": hashlib.sha256(token.encode("utf-8")).hexdigest(),
                "p_password_hash": password_hash,
                "p_password_salt": password_salt,
                "p_user_id": f"usr-{secrets.token_hex(8)}",
                "p_totp_secret_encrypted": encrypted_secret,
            },
        )
    except TeamServiceError as exc:
        if exc.status_code == 400:
            raise ValueError("Invitation is invalid, expired, or already claimed; existing accounts require account linking.") from exc
        raise
    if not isinstance(result, dict):
        raise TeamServiceError("Invitation claim returned an invalid response.")
    return result, totp_secret, authenticator_uri(totp_secret, result["email"])


async def authenticate_database_user(
    email: str,
    password: str,
    hospital_id: str | None = None,
) -> dict[str, Any]:
    clean_email = email.strip().lower()
    accounts = await _request(
        "GET",
        "clinic_users",
        params={
            "email": f"eq.{clean_email}",
            "select": "id,email,name,phone,password_hash,password_salt,role,is_active,email_verified_at,mfa_enabled,totp_secret_encrypted",
            "limit": "1",
        },
    )
    if not accounts:
        raise ValueError("Invalid email or password.")
    account = accounts[0]
    if not account.get("is_active") or not verify_password(
        password,
        account.get("password_hash", ""),
        account.get("password_salt", ""),
    ):
        raise ValueError("Invalid email or password.")
    if not account.get("email_verified_at"):
        raise ValueError("Verify your invited email address before signing in.")

    identity = await _build_identity(account, hospital_id)
    encrypted_secret = account.get("totp_secret_encrypted")
    if not encrypted_secret:
        secret = generate_totp_secret()
        encrypted_secret = encrypt_totp_secret(secret, settings.MFA_ENCRYPTION_KEY)
        await _request(
            "PATCH",
            "clinic_users",
            params={"id": f"eq.{account['id']}"},
            payload={"totp_secret_encrypted": encrypted_secret},
        )
    else:
        secret = decrypt_totp_secret(encrypted_secret, settings.MFA_ENCRYPTION_KEY)

    purpose = "mfa_login" if account.get("mfa_enabled") else "mfa_setup"
    identity["mfa_setup_required"] = purpose == "mfa_setup"
    challenge = create_access_token(
        {**identity, "mfa_pending": True, "purpose": purpose},
        expires_minutes=10,
    )
    if purpose == "mfa_setup":
        identity["mfa_setup"] = {
            "secret": secret,
            "authenticator_uri": authenticator_uri(secret, clean_email),
        }
    else:
        identity.pop("mfa_setup_required", None)
    return {
        "status": "mfa_required" if purpose == "mfa_login" else "mfa_setup_required",
        "challenge_token": challenge,
        "profile": identity,
        **(identity.pop("mfa_setup") if purpose == "mfa_setup" else {}),
    }


async def _build_identity(account: dict[str, Any], hospital_id: str | None) -> dict[str, Any]:
    if account.get("role") == "super_admin":
        name = str(account["name"])
        return {
            "id": account["id"],
            "sub": account["id"],
            "name": name,
            "initials": "".join(part[0] for part in name.split()[:2]).upper(),
            "email": account["email"],
            "phone": account.get("phone") or "",
            "role": "super_admin",
        }

    if account.get("role") == "patient":
        raise ValueError("Patient sign-in is unavailable until patient partner membership is configured.")

    memberships = await _request(
        "GET",
        "tenant_memberships",
        params={
            "user_id": f"eq.{account['id']}",
            "status": "eq.active",
            "select": "hospital_id,role_id,tenant_roles(id,role_key,name,permissions)",
        },
    )
    if not isinstance(memberships, list) or not all(isinstance(item, dict) for item in memberships):
        raise TeamServiceError("Authentication storage returned invalid memberships.")
    if hospital_id:
        memberships = [m for m in memberships if m.get("hospital_id") == hospital_id]
    if len(memberships) != 1:
        if not memberships:
            raise ValueError("No active partner membership was found for this account.")
        raise ValueError("Select a partner tenant before signing in.")
    membership = memberships[0]
    role = membership.get("tenant_roles")
    if (
        not isinstance(role, dict)
        or not isinstance(role.get("role_key"), str)
        or not role["role_key"]
        or not isinstance(role.get("permissions"), list)
        or not all(isinstance(permission, str) for permission in role["permissions"])
        or not isinstance(membership.get("role_id"), str)
        or not isinstance(membership.get("hospital_id"), str)
    ):
        raise TeamServiceError("The account's assigned tenant role is unavailable.")
    name = str(account["name"])
    return {
        "id": account["id"],
        "sub": account["id"],
        "name": name,
        "initials": "".join(part[0] for part in name.split()[:2]).upper(),
        "email": account["email"],
        "phone": account.get("phone") or "",
        "role": "admin" if role.get("role_key") == "tenant_admin" else "staff",
        "tenant_role": role.get("role_key"),
        "tenant_role_id": membership["role_id"],
        "permissions": role.get("permissions") or [],
        "hospital_id": membership["hospital_id"],
    }


async def resolve_session_identity(claims: dict[str, Any]) -> dict[str, Any]:
    user_id = claims.get("sub")
    role = claims.get("role")
    if (
        not isinstance(user_id, str)
        or not user_id.strip()
        or claims.get("id") != user_id
        or role not in ("admin", "staff", "super_admin")
    ):
        raise ValueError("Invalid session identity.")
    hospital_id = claims.get("hospital_id")
    if role != "super_admin" and (not isinstance(hospital_id, str) or not hospital_id.strip()):
        raise ValueError("Invalid session partner.")

    accounts = await _request(
        "GET",
        "clinic_users",
        params={
            "id": f"eq.{user_id}",
            "select": "id,email,name,phone,role,is_active,email_verified_at,mfa_enabled",
            "limit": "1",
        },
    )
    if not isinstance(accounts, list):
        raise TeamServiceError("Authentication storage returned an invalid account response.")
    if not accounts:
        raise ValueError("Account is unavailable.")
    account = accounts[0]
    if (
        not isinstance(account, dict)
        or account.get("id") != user_id
        or account.get("is_active") is not True
        or not account.get("email_verified_at")
        or account.get("mfa_enabled") is not True
        or not isinstance(account.get("name"), str)
        or not isinstance(account.get("email"), str)
    ):
        raise ValueError("Account is unavailable.")
    if role == "super_admin" and account.get("role") != "super_admin":
        raise ValueError("Account role has changed.")
    if role != "super_admin" and account.get("role") not in ("admin", "staff"):
        raise ValueError("Account role has changed.")

    identity = await _build_identity(account, hospital_id if role != "super_admin" else None)
    if identity.get("role") != role or (
        role != "super_admin"
        and (
            identity.get("hospital_id") != hospital_id
            or identity.get("tenant_role_id") != claims.get("tenant_role_id")
            or identity.get("tenant_role") != claims.get("tenant_role")
        )
    ):
        raise ValueError("Account membership has changed.")
    return {**claims, **identity, "mfa_enabled": True}


async def verify_mfa_challenge(
    challenge: dict[str, Any],
    code: str,
) -> tuple[dict[str, Any], str]:
    if not challenge.get("mfa_pending") or challenge.get("purpose") not in ("mfa_setup", "mfa_login"):
        raise ValueError("A valid MFA challenge is required.")
    accounts = await _request(
        "GET",
        "clinic_users",
        params={
            "id": f"eq.{challenge.get('sub')}",
            "select": "id,email,name,phone,password_hash,password_salt,role,is_active,email_verified_at,mfa_enabled,totp_secret_encrypted",
            "limit": "1",
        },
    )
    if not accounts or not accounts[0].get("is_active"):
        raise ValueError("Account is unavailable.")
    account = accounts[0]
    encrypted_secret = account.get("totp_secret_encrypted")
    if not encrypted_secret:
        raise TeamServiceError("Authenticator setup is not initialized for this account.")
    secret = decrypt_totp_secret(encrypted_secret, settings.MFA_ENCRYPTION_KEY)
    if not verify_totp(secret, code):
        raise ValueError("Authenticator code is invalid or expired.")

    if challenge["purpose"] == "mfa_setup":
        await _request(
            "PATCH",
            "clinic_users",
            params={"id": f"eq.{account['id']}"},
            payload={"mfa_enabled": True},
        )

    identity = await _build_identity(account, challenge.get("hospital_id"))
    identity["mfa_enabled"] = True
    identity["sid"] = challenge.get("sid", challenge["jti"])
    token = create_access_token(identity, expires_minutes=30)
    return identity, token
