import asyncio
import json
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import AsyncMock, patch

from core.dependencies import RateLimitExceeded, limiter, rate_limit_handler
import httpx
from core.security import create_access_token, get_current_user, get_current_user_optional, require_admin_role, require_permission, verify_access_token
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from routes.auth import router
from services.team_service import (
    TeamServiceError,
    _build_identity,
    _request,
    create_invited_user_session,
    is_session_token_revoked,
    revoke_session_token,
)


class TestAuthReadiness(unittest.TestCase):
    def setUp(self):
        app = FastAPI()
        app.include_router(router)
        app.state.limiter = limiter
        app.add_exception_handler(RateLimitExceeded, rate_limit_handler)
        self.user = {"role": "admin", "hospital_id": "clinic-a"}
        app.dependency_overrides[require_admin_role] = lambda: self.user
        self.client = TestClient(app)

    def test_real_registration_and_otp_delivery_fail_closed(self):
        with patch("routes.auth.settings.USE_MOCK_DATA", False), \
             patch("routes.auth.register_user") as register, \
             patch("routes.auth.generate_otp") as generate:
            response = self.client.post("/auth/register", json={
                "name": "Test Patient",
                "email": "patient@example.test",
                "password": "Password123",
            })
            self.assertEqual(response.status_code, 503)
            register.assert_not_called()
            response = self.client.post("/auth/send-otp", json={"email": "patient@example.test"})
            self.assertEqual(response.status_code, 503)
            generate.assert_not_called()
            response = self.client.post("/auth/verify-otp", json={"email": "patient@example.test", "otp": "123456"})
            self.assertEqual(response.status_code, 503)

    def test_mock_otp_generation_remains_available(self):
        with patch("routes.auth.settings.USE_MOCK_DATA", True), \
             patch("routes.auth.generate_otp", return_value="123456") as generate:
            response = self.client.post("/auth/send-otp", json={"email": "patient@example.test"})
            self.assertEqual(response.status_code, 200)
            generate.assert_called_once_with("patient@example.test")

    def test_registration_validates_and_passes_patient_country(self):
        body = {"name": "Test Patient", "email": "patient@example.test", "password": "Password123", "countryCode": "us"}
        with patch("routes.auth.settings.USE_MOCK_DATA", True), \
             patch("routes.auth.register_user", return_value=({"role": "patient"}, "token")) as register, \
             patch("routes.auth.get_hospital", return_value={"name": "Clinic"}):
            self.assertEqual(self.client.post("/auth/register", json=body).status_code, 200)
            self.assertEqual(register.call_args.kwargs["country_code"], "US")
            self.assertEqual(self.client.post("/auth/register", json={**body, "countryCode": "12"}).status_code, 422)

    def test_login_storage_error_returns_503(self):
        with patch("routes.auth.settings.USE_MOCK_DATA", False), \
             patch("routes.auth.authenticate_database_user", new_callable=AsyncMock, side_effect=TeamServiceError("unavailable")):
            response = self.client.post("/auth/login", json={"email": "patient@example.test", "password": "Password123"})
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json()["detail"], "Authentication storage is unavailable.")

    def test_real_patient_login_fails_closed_instead_of_granting_a_staff_role(self):
        account = {
            "id": "patient-a", "name": "Example Patient", "email": "patient@example.test",
            "role": "patient", "is_active": True, "email_verified_at": "2026-01-01",
            "password_hash": "hash", "password_salt": "salt",
        }
        with patch("routes.auth.settings.USE_MOCK_DATA", False), \
             patch("services.team_service.verify_password", return_value=True), \
             patch("services.team_service._request", new_callable=AsyncMock, return_value=[account]) as request:
            response = self.client.post("/auth/login", json={"email": "patient@example.test", "password": "Password123"})
        self.assertEqual(response.status_code, 401)
        self.assertIn("Patient sign-in is unavailable", response.json()["detail"])
        self.assertEqual(request.await_count, 1)

    def test_patient_admin_login_is_forbidden(self):
        with patch("routes.auth.settings.USE_MOCK_DATA", True), \
             patch("routes.auth.authenticate_user", return_value=({"role": "patient", "hospital_id": "clinic-a"}, "token")), \
             patch("routes.auth.get_hospital", return_value={"facilityType": "clinic"}):
            response = self.client.post("/auth/admin-login", json={"email": "patient@example.test", "password": "Password123"})
        self.assertEqual(response.status_code, 403)

    def test_google_auth_uses_requested_hospital_scope(self):
        with patch("routes.auth.authenticate_or_register_google_user", return_value=({}, "token", "patient")) as auth:
            response = self.client.post(
                "/auth/google",
                json={
                    "email": "patient@example.test",
                    "hospital_id": "clinic-a",
                    "portal_intent": "patient",
                },
            )
        self.assertEqual(response.status_code, 200)
        auth.assert_called_once_with(
            email="patient@example.test",
            name="Google User",
            portal_intent="patient",
            hospital_id="clinic-a",
            id_token=None,
        )

    def test_invites_require_hospital_scope_and_forbid_super_admin_role(self):
        body = {"name": "Patient", "email": "patient@example.test", "role": "patient", "hospital_id": "clinic-a"}
        with patch("routes.auth.get_all_hospitals", return_value=[{"id": "clinic-a", "name": "Clinic A"}]), \
             patch("routes.auth.create_user_invite", return_value={"token": "test-invite"}) as create, \
             patch("routes.auth.send_user_invite_notification", new_callable=AsyncMock, return_value={}):
            self.assertEqual(self.client.post("/auth/invite", json=body).status_code, 200)
            create.assert_called_once()
            for user, data, expected in (
                ({"role": "admin"}, body, 403),
                ({"role": "admin", "hospital_id": "clinic-b"}, body, 403),
                ({"role": "admin", "hospital_id": "clinic-a"}, {**body, "role": "super_admin"}, 403),
                ({"role": "admin", "hospital_id": "clinic-a"}, {**body, "role": "doctor"}, 503),
                ({"role": "super_admin"}, {**body, "hospital_id": "missing"}, 404),
            ):
                self.user = user
                self.assertEqual(self.client.post("/auth/invite", json=data).status_code, expected)
            create.assert_called_once()
            self.user = {"role": "admin", "hospital_id": "clinic-a"}
            self.assertEqual(self.client.post("/auth/invite", json={**body, "role": "admin"}).status_code, 200)
            self.user = {"role": "super_admin"}
            self.assertEqual(self.client.post("/auth/invite", json={**body, "role": "admin"}).status_code, 200)
            self.assertEqual(create.call_count, 3)

    def test_real_invitation_activation_is_unavailable(self):
        with patch("routes.auth.settings.USE_MOCK_DATA", False), \
             patch("routes.auth.accept_user_invite") as password_claim, \
             patch("routes.auth.accept_user_invite_with_google") as google_claim:
            response = self.client.post("/auth/accept-invite", json={"token": "test", "password": "Password123"})
            self.assertEqual(response.status_code, 503)
            response = self.client.post("/auth/accept-invite-google", json={"token": "test", "email": "patient@example.test"})
            self.assertEqual(response.status_code, 503)
            password_claim.assert_not_called()
            google_claim.assert_not_called()


class TestAuthenticatedSession(unittest.TestCase):
    def test_session_returns_only_verified_identity_claims(self):
        app = FastAPI()
        app.include_router(router)
        claims = {
            "id": "patient-a", "name": "Synthetic Patient", "email": "patient@example.test",
            "role": "patient", "hospital_id": "clinic-a", "private_field": "not for the browser",
        }
        with TestClient(app) as client:
            self.assertEqual(client.get("/auth/session").status_code, 401)
            response = client.get(
                "/auth/session", headers={"Authorization": "Bearer " + create_access_token(claims)},
            )
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.headers["cache-control"], "no-store")
            profile = response.json()["profile"]
            self.assertEqual(profile["role"], "patient")
            self.assertEqual(profile["hospital_id"], "clinic-a")
            self.assertEqual(profile["initials"], "SP")
            self.assertNotIn("private_field", profile)
            self.assertNotIn("jti", profile)
            challenge = create_access_token({**claims, "mfa_pending": True})
            self.assertEqual(client.get("/auth/session", headers={"Authorization": "Bearer " + challenge}).status_code, 401)
            invalid = create_access_token({**claims, "role": "unsupported"})
            self.assertEqual(client.get("/auth/session", headers={"Authorization": "Bearer " + invalid}).status_code, 401)
            expired = create_access_token(claims, expires_minutes=-1)
            self.assertEqual(client.get("/auth/session", headers={"Authorization": "Bearer " + expired}).status_code, 401)
            with patch("core.security.is_token_revoked", return_value=True):
                self.assertEqual(
                    client.get("/auth/session", headers={"Authorization": "Bearer " + create_access_token(claims)}).status_code,
                    401,
                )


class TestAccountPartnerResolution(unittest.IsolatedAsyncioTestCase):
    async def test_unambiguous_membership_sets_the_authenticated_partner(self):
        account = {"id": "staff-a", "name": "Example Staff", "email": "staff@example.test", "role": "admin"}
        role = {"role_key": "tenant_admin", "permissions": ["appointments.read"]}
        for partner in ("clinic-a", "hospital-b"):
            membership = {"hospital_id": partner, "role_id": "role-a", "tenant_roles": role}
            with self.subTest(partner=partner), patch(
                "services.team_service._request", new_callable=AsyncMock, return_value=[membership],
            ):
                identity = await _build_identity(account, None)
            self.assertEqual(identity["hospital_id"], partner)
            self.assertEqual(identity["role"], "admin")

    async def test_missing_or_ambiguous_membership_does_not_choose_a_partner(self):
        account = {"id": "staff-a", "name": "Example Staff", "email": "staff@example.test", "role": "admin"}
        memberships = [{"hospital_id": "clinic-a"}, {"hospital_id": "hospital-b"}]
        for result, message in (
            ([], "No active partner membership"),
            (memberships, "Select a partner tenant"),
        ):
            with self.subTest(message=message), patch(
                "services.team_service._request", new_callable=AsyncMock, return_value=result,
            ):
                with self.assertRaisesRegex(ValueError, message):
                    await _build_identity(account, None)

    async def test_patient_account_cannot_be_given_a_staff_identity(self):
        account = {"id": "patient-a", "name": "Example Patient", "email": "patient@example.test", "role": "patient"}
        with patch("services.team_service._request", new_callable=AsyncMock) as request:
            with self.assertRaisesRegex(ValueError, "Patient sign-in is unavailable"):
                await _build_identity(account, None)
            request.assert_not_awaited()

    async def test_storage_connection_failure_is_reported(self):
        client = AsyncMock()
        client.request.side_effect = httpx.ConnectError("unavailable")
        with patch("services.team_service.get_client", new_callable=AsyncMock, return_value=client):
            with self.assertRaises(TeamServiceError):
                await _request("GET", "clinic_users")

    async def test_invitation_mfa_challenge_contains_user_subject(self):
        claim = {
            "user_id": "staff-a", "name": "Example Staff", "email": "staff@example.test",
            "hospital_id": "clinic-a", "role_id": "role-a", "role_key": "receptionist",
        }
        with patch("services.team_service.authenticator_uri", return_value="otpauth://example"):
            _, token, _, _ = create_invited_user_session(claim, totp_secret="test-secret")
        self.assertEqual(verify_access_token(token)["sub"], "staff-a")

    async def test_revocation_storage_request_uses_atomic_insert(self):
        requests = []

        def handle(request):
            requests.append(request)
            if request.method == "GET":
                return httpx.Response(200, json=[])
            return httpx.Response(201, json=[{"token_hash": json.loads(request.content)["token_hash"]}])

        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as client:
            with patch("services.team_service.get_client", new_callable=AsyncMock, return_value=client):
                claims = {"jti": "synthetic-token-id", "exp": 4_102_444_800}
                self.assertFalse(await is_session_token_revoked(claims))
                self.assertTrue(await revoke_session_token(claims, "token"))
        self.assertEqual(requests[1].url.params["on_conflict"], "token_hash")
        self.assertEqual(requests[1].headers["prefer"], "resolution=ignore-duplicates,return=representation")
        self.assertNotIn("synthetic-token-id", requests[1].content.decode())


class TestLiveSessionAuthorization(unittest.TestCase):
    def setUp(self):
        self.account = {
            "id": "staff-a", "name": "Example Staff", "email": "staff@example.test",
            "role": "admin", "is_active": True, "email_verified_at": "2026-01-01",
            "mfa_enabled": True, "password_hash": "hash", "password_salt": "salt",
            "totp_secret_encrypted": "encrypted",
        }
        self.membership = {
            "hospital_id": "clinic-a", "role_id": "role-a",
            "tenant_roles": {"id": "role-a", "role_key": "receptionist", "permissions": ["appointments.read"]},
        }
        self.revocations = set()
        self.revocation_storage_available = True
        self.revocation_writes_available = True
        self.refresh_paused = threading.Event()
        self.resume_refresh = threading.Event()
        self.pause_refresh = False
        app = FastAPI()
        app.include_router(router)
        app.state.limiter = limiter
        app.add_exception_handler(RateLimitExceeded, rate_limit_handler)

        @app.get("/protected")
        async def protected(user: dict = Depends(require_permission("appointments.read"))):
            return {"user": user}

        @app.get("/identity")
        async def identity(user: dict = Depends(get_current_user)):
            return {"user": user}

        @app.get("/optional")
        async def optional(user: dict | None = Depends(get_current_user_optional)):
            return {"user": user}

        self.client = TestClient(app)
        self.addCleanup(self.client.close)
        self.mode = patch("core.security.settings.USE_MOCK_DATA", False)
        self.mode.start()
        self.addCleanup(self.mode.stop)
        self.revoked = patch("core.security.is_token_revoked", return_value=False)
        self.revoked.start()
        self.addCleanup(self.revoked.stop)
        self.local_revoke = patch("routes.auth.revoke_token")
        self.local_revoke.start()
        self.addCleanup(self.local_revoke.stop)
        self.storage = patch("services.team_service._request", new_callable=AsyncMock, side_effect=self._storage)
        self.request = self.storage.start()
        self.addCleanup(self.storage.stop)
        self.claims = {
            "id": "staff-a", "sub": "staff-a", "role": "staff", "hospital_id": "clinic-a",
            "tenant_role": "receptionist", "tenant_role_id": "role-a",
            "permissions": ["appointments.read"],
        }

    async def _storage(self, method, path, **kwargs):
        if path == "auth_token_revocations":
            if not self.revocation_storage_available:
                raise TeamServiceError("unavailable")
            if method == "GET":
                query = kwargs["params"]["token_hash"]
                hashes = query.removeprefix("in.(").removesuffix(")").split(",")
                return [{"token_hash": value} for value in hashes if value in self.revocations]
            if method == "POST":
                if not self.revocation_writes_available:
                    raise TeamServiceError("unavailable")
                if self.pause_refresh and kwargs["payload"]["revocation_type"] == "token":
                    self.refresh_paused.set()
                    if not await asyncio.to_thread(self.resume_refresh.wait, 5):
                        raise AssertionError("Timed out waiting to resume refresh")
                token_hash = kwargs["payload"]["token_hash"]
                if token_hash in self.revocations:
                    return []
                self.revocations.add(token_hash)
                return [{"token_hash": token_hash}]
        if path == "clinic_users":
            return [self.account] if self.account else []
        if path == "tenant_memberships":
            return [self.membership] if self.membership else []
        raise AssertionError(f"Unexpected storage request: {path}")

    def headers(self, claims=None):
        return {"Authorization": f"Bearer {create_access_token(claims or self.claims)}"}

    def test_active_session_uses_current_database_permissions(self):
        self.assertEqual(self.client.get("/protected", headers=self.headers()).status_code, 200)
        self.membership["tenant_roles"]["permissions"] = []
        self.assertEqual(self.client.get("/protected", headers=self.headers()).status_code, 403)
        response = self.client.get("/identity", headers=self.headers())
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["user"]["permissions"], [])

    def test_inactive_account_missing_membership_and_changed_role_are_rejected(self):
        self.account["is_active"] = False
        self.assertEqual(self.client.get("/identity", headers=self.headers()).status_code, 401)
        self.account["is_active"] = True
        self.account["mfa_enabled"] = False
        self.assertEqual(self.client.get("/identity", headers=self.headers()).status_code, 401)
        self.account["mfa_enabled"] = True
        self.membership = None
        self.assertEqual(self.client.get("/optional", headers=self.headers()).status_code, 401)
        self.membership = {
            "hospital_id": "clinic-a", "role_id": "role-b",
            "tenant_roles": {"id": "role-b", "role_key": "doctor", "permissions": ["appointments.read"]},
        }
        self.assertEqual(self.client.get("/identity", headers=self.headers()).status_code, 401)

    def test_tenant_mismatch_and_unavailable_storage_fail_closed(self):
        self.membership["hospital_id"] = "clinic-b"
        self.assertEqual(self.client.get("/identity", headers=self.headers()).status_code, 401)
        self.request.side_effect = TeamServiceError("unavailable")
        self.assertEqual(self.client.get("/identity", headers=self.headers()).status_code, 503)
        self.assertEqual(self.client.get("/optional").json(), {"user": None})
        self.assertEqual(self.client.get("/optional", headers={"Authorization": "Bearer invalid"}).status_code, 401)

    def test_invalid_membership_data_returns_storage_error(self):
        self.membership["tenant_roles"]["permissions"] = "invalid"
        self.assertEqual(self.client.get("/identity", headers=self.headers()).status_code, 503)

    def test_refresh_checks_current_session_and_rejects_mfa_challenges(self):
        self.membership = None
        with patch("routes.auth.revoke_token") as revoke:
            response = self.client.post("/auth/refresh", headers=self.headers())
            self.assertEqual(response.status_code, 401)
            revoke.assert_not_called()
            challenge = {**self.claims, "mfa_pending": True, "purpose": "mfa_login"}
            self.assertEqual(self.client.post("/auth/refresh", headers=self.headers(challenge)).status_code, 401)
            revoke.assert_not_called()

    def test_refresh_rotates_with_current_permissions_and_short_lifetime(self):
        self.membership["tenant_roles"]["permissions"] = []
        headers = self.headers()
        response = self.client.post("/auth/refresh", headers=headers)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(self.revocations), 1)
        token = verify_access_token(response.json()["token"])
        self.assertEqual(token["permissions"], [])
        self.assertLessEqual(token["exp"] - time.time(), 1800)
        self.assertEqual(self.client.post("/auth/refresh", headers=headers).status_code, 401)

    def test_logout_revokes_token_across_requests_and_is_idempotent(self):
        headers = self.headers()
        self.assertEqual(self.client.get("/identity", headers=headers).status_code, 200)
        self.assertEqual(self.client.post("/auth/logout", headers=headers).status_code, 200)
        self.assertEqual(self.client.get("/identity", headers=headers).status_code, 401)
        self.assertEqual(self.client.post("/auth/logout", headers=headers).status_code, 200)

    def test_logout_of_original_token_revokes_rotated_session(self):
        headers = self.headers()
        refreshed = self.client.post("/auth/refresh", headers=headers)
        self.assertEqual(refreshed.status_code, 200, refreshed.text)
        new_headers = {"Authorization": f"Bearer {refreshed.json()['token']}"}
        self.assertEqual(self.client.get("/identity", headers=new_headers).status_code, 200)
        self.assertEqual(self.client.post("/auth/logout", headers=headers).status_code, 200)
        self.assertEqual(self.client.get("/identity", headers=new_headers).status_code, 401)

    def test_logout_during_refresh_revokes_the_resulting_session(self):
        headers = self.headers()
        self.pause_refresh = True
        with ThreadPoolExecutor(max_workers=1) as executor:
            refresh = executor.submit(self.client.post, "/auth/refresh", headers=headers)
            try:
                self.assertTrue(self.refresh_paused.wait(5))
                self.assertEqual(self.client.post("/auth/logout", headers=headers).status_code, 200)
            finally:
                self.resume_refresh.set()
            response = refresh.result(timeout=5)
        self.assertEqual(response.status_code, 200, response.text)
        refreshed = {"Authorization": f"Bearer {response.json()['token']}"}
        self.assertEqual(self.client.get("/identity", headers=refreshed).status_code, 401)

    def test_revocation_storage_failure_never_reports_success(self):
        headers = self.headers()
        self.revocation_storage_available = False
        self.assertEqual(self.client.get("/identity", headers=headers).status_code, 503)
        self.assertEqual(self.client.post("/auth/refresh", headers=headers).status_code, 503)
        self.assertEqual(self.client.post("/auth/logout", headers=headers).status_code, 503)

    def test_failed_revocation_write_cannot_issue_a_refreshed_token(self):
        headers = self.headers()
        self.revocation_writes_available = False
        self.assertEqual(self.client.post("/auth/refresh", headers=headers).status_code, 503)
        self.assertEqual(self.client.post("/auth/logout", headers=headers).status_code, 503)
        self.assertFalse(self.revocations)

    def test_revoked_mfa_challenge_cannot_be_used(self):
        challenge = {**self.claims, "mfa_pending": True, "purpose": "mfa_login"}
        headers = self.headers(challenge)
        self.assertEqual(self.client.post("/auth/logout", headers=headers).status_code, 200)
        with patch("routes.auth.verify_mfa_challenge", new_callable=AsyncMock) as verify:
            response = self.client.post("/auth/mfa/verify", json={"code": "123456"}, headers=headers)
        self.assertEqual(response.status_code, 401)
        verify.assert_not_awaited()

    def test_platform_admin_requires_an_active_platform_account(self):
        self.account["role"] = "super_admin"
        claims = {"id": "staff-a", "sub": "staff-a", "role": "super_admin"}
        self.assertEqual(self.client.get("/identity", headers=self.headers(claims)).status_code, 200)
        self.account["role"] = "admin"
        self.assertEqual(self.client.get("/identity", headers=self.headers(claims)).status_code, 401)

    def test_password_mfa_and_membership_revocation_flow(self):
        with patch("services.team_service.verify_password", return_value=True), \
             patch("services.team_service.decrypt_totp_secret", return_value="secret"), \
             patch("services.team_service.verify_totp", return_value=True):
            login = self.client.post("/auth/login", json={"email": "staff@example.test", "password": "Password123"})
            self.assertEqual(login.status_code, 200, login.text)
            challenge = login.json()["challenge_token"]
            verified = self.client.post(
                "/auth/mfa/verify", json={"code": "123456"},
                headers={"Authorization": f"Bearer {challenge}"},
            )
            self.assertEqual(verified.status_code, 200, verified.text)
            replay = self.client.post(
                "/auth/mfa/verify", json={"code": "123456"},
                headers={"Authorization": f"Bearer {challenge}"},
            )
            self.assertEqual(replay.status_code, 401)
            headers = {"Authorization": f"Bearer {verified.json()['token']}"}
            self.assertEqual(self.client.get("/protected", headers=headers).status_code, 200)
            self.membership = None
            self.assertEqual(self.client.get("/protected", headers=headers).status_code, 401)
            self.assertEqual(
                self.client.post("/auth/logout", headers={"Authorization": f"Bearer {challenge}"}).status_code,
                200,
            )
            self.assertEqual(self.client.get("/identity", headers=headers).status_code, 401)

