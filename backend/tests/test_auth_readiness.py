import unittest
from unittest.mock import AsyncMock, patch

from core.dependencies import RateLimitExceeded, limiter, rate_limit_handler
from core.security import require_admin_role
from fastapi import FastAPI
from fastapi.testclient import TestClient
from routes.auth import router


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

