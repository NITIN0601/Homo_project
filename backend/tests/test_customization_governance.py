import asyncio
import copy
import unittest
from unittest.mock import AsyncMock, patch

from core.security import require_admin_role, require_super_admin_role
from fastapi import FastAPI
from fastapi.testclient import TestClient
from routes.hospital import router, settings
from services.auth_service import authenticate_user
from services.doctor_service import create_doctor
from services.hospital_service import update_hospital_customization
from services.onboarding_service import _onboard_doctor


class TestCustomizationGovernance(unittest.TestCase):
    def setUp(self):
        self.hospital = {
            "id": "clinic-a",
            "features": {"enableBillingHistory": True, "enableVoiceStudio": False},
            "adminCustomization": {
                "enabled": True,
                "sections": ["branding"],
                "features": ["enableBillingHistory", "enableVoiceStudio"],
            },
        }
        self.user = {"role": "admin", "hospital_id": "clinic-a"}
        app = FastAPI()
        app.include_router(router)
        app.dependency_overrides[require_admin_role] = lambda: self.user
        app.dependency_overrides[require_super_admin_role] = lambda: self.user
        self.client = TestClient(app)
        self.patches = [
            patch("routes.hospital.get_all_hospitals", side_effect=lambda: [copy.deepcopy(self.hospital)]),
            patch("routes.hospital.save_hospital", side_effect=self.save_hospital),
            patch("routes.hospital.update_hospital_customization", side_effect=self.update_customization),
        ]
        for item in self.patches:
            item.start()
            self.addCleanup(item.stop)

    def save_hospital(self, hospital):
        self.hospital = copy.deepcopy(hospital)
        return hospital

    def update_customization(self, _hospital_id, payload):
        self.hospital.update(payload)
        return self.hospital

    def test_denies_unassigned_and_cross_hospital_admins(self):
        for assigned in (None, "clinic-b"):
            self.user["hospital_id"] = assigned
            response = self.client.put("/hospitals/clinic-a/customization", json={"branding": {}})
            self.assertEqual(response.status_code, 403)

    def test_only_delegated_sections_are_editable_and_lock_is_enforced(self):
        path = "/hospitals/clinic-a/customization"
        self.assertEqual(self.client.put(path, json={"name": "Other"}).status_code, 403)
        self.assertEqual(self.client.put(path, json={"branding": {"primaryColor": "#123456"}}).status_code, 200)
        self.hospital["adminCustomization"]["enabled"] = False
        self.assertEqual(self.client.put(path, json={"branding": {}}).status_code, 403)

    def test_feature_delegation_cannot_override_super_admin_limit(self):
        path = "/hospitals/clinic-a/features"
        self.assertEqual(self.client.patch(path, json={"enableBillingHistory": False}).status_code, 200)
        self.assertEqual(self.client.patch(path, json={"enableBillingHistory": True}).status_code, 200)
        self.assertEqual(self.client.patch(path, json={"enableVoiceStudio": True}).status_code, 403)
        self.assertEqual(self.client.patch(path, json={"enableECommerce": False}).status_code, 403)
        self.assertEqual(self.client.patch("/hospitals/missing/features", json={}).status_code, 404)

    def test_public_hospital_responses_omit_integration_secrets_and_reject_unknown_tenants(self):
        self.hospital.update({
            "slug": "clinic-a-slug",
            "name": "Clinic A",
            "llmConfig": {"apiKey": "secret-test"},
            "paymentGateway": {"apiKey": "secret-test"},
            "contact": {"phone": "123", "unlistedCredential": "secret-test"},
            "doctor": {"name": "Doctor", "credential": "secret-test"},
            "socialMedia": {"whatsapp": {"chatUrl": "https://example.test", "apiToken": "secret-test"}},
        })
        with patch("routes.hospital.list_hospitals", return_value=[copy.deepcopy(self.hospital)]):
            for path in ("/hospitals", "/hospitals/clinic-a", "/hospitals/clinic-a-slug"):
                response = self.client.get(path)
                self.assertEqual(response.status_code, 200)
                self.assertNotIn("secret-test", response.text)
            response = self.client.get("/hospitals/active", headers={"X-Tenant-ID": "clinic-a"})
            self.assertEqual(response.status_code, 200)
            self.assertNotIn("secret-test", response.text)
            self.assertEqual(self.client.get("/hospitals/missing").status_code, 404)
            self.assertEqual(self.client.get("/hospitals/missing/features").status_code, 404)
            self.assertEqual(self.client.get("/hospitals/active", headers={"X-Tenant-ID": "missing"}).status_code, 404)

    def test_super_admin_sets_and_revokes_policy(self):
        self.user = {"role": "super_admin"}
        path = "/super-admin/hospitals/clinic-a/customization-policy"
        self.assertEqual(self.client.put(path, json={"enabled": True, "sections": ["unknown"]}).status_code, 422)
        response = self.client.put(path, json={"enabled": False, "sections": ["doctor"], "features": []})
        self.assertEqual(response.status_code, 200)
        self.assertFalse(self.hospital["adminCustomization"]["enabled"])

    def test_mock_mode_cannot_be_changed_at_runtime(self):
        self.user = {"role": "super_admin"}
        for production in (False, True):
            for initial in (False, True):
                with self.subTest(production=production, initial=initial), \
                     patch("routes.hospital.settings.IS_PRODUCTION", production), \
                     patch("routes.hospital.settings.USE_MOCK_DATA", initial):
                    response = self.client.post("/platform/toggle-dev-mode", json={"use_mock_data": not initial})
                    self.assertEqual(response.status_code, 404)
                    self.assertEqual(settings.USE_MOCK_DATA, initial)

    def test_feature_and_policy_update_is_atomic_and_preserves_unchanged_features(self):
        self.user = {"role": "super_admin"}
        path = "/super-admin/hospitals/clinic-a/features"
        policy = {"enabled": True, "sections": ["doctor"], "features": ["enableBillingHistory"]}
        response = self.client.put(path, json={"features": {"enableVoiceStudio": True}, "adminCustomization": policy})
        self.assertEqual(response.status_code, 200)
        self.assertTrue(self.hospital["features"]["enableBillingHistory"])
        self.assertTrue(self.hospital["features"]["enableVoiceStudio"])
        self.assertEqual(self.hospital["adminCustomization"], policy)
        before = copy.deepcopy(self.hospital)
        response = self.client.put(path, json={"features": {"enableVoiceStudio": False}, "adminCustomization": {**policy, "sections": ["invalid"]}})
        self.assertEqual(response.status_code, 422)
        self.assertEqual(self.hospital, before)

    def test_onboarding_rejects_unknown_delegation_before_creating_hospital(self):
        self.user = {"role": "super_admin"}
        with patch("routes.hospital.onboard", new_callable=AsyncMock) as onboard:
            response = self.client.post("/super-admin/onboard-hospital", json={
                "id": "new-clinic",
                "name": "New Clinic",
                "doctor_name": "Doctor",
                "doctor_email": "doctor@example.com",
                "admin_customization": {"enabled": True, "sections": ["invalid"], "features": []},
            })
            self.assertEqual(response.status_code, 422)
            self.assertEqual(response.json()["detail"], "Unknown customization section or feature.")
            onboard.assert_not_awaited()

    def test_onboarding_persists_policy_and_feature_limits(self):
        self.user = {"role": "super_admin"}
        policy = {"enabled": True, "sections": ["branding"], "features": ["enableBillingHistory"]}
        with patch("services.hospital_service.get_all_hospitals", return_value=[]), \
             patch("services.hospital_service.save_hospital", side_effect=lambda record: record), \
             patch("services.onboarding_service._onboard_doctor", new_callable=AsyncMock, return_value={"doctor": {"id": "doctor", "bio": "Physician"}}), \
             patch("services.onboarding_service.save_hospital", side_effect=lambda record: record) as save_hospital, \
             patch("services.onboarding_service.record_audit_entry"):
            response = self.client.post("/super-admin/onboard-hospital", json={
                "id": "new-clinic",
                "name": "New Clinic",
                "doctor_name": "Doctor",
                "doctor_email": "doctor@example.com",
                "features": {"enableBillingHistory": False},
                "admin_customization": policy,
            })
        self.assertEqual(response.status_code, 200, response.text)
        hospital = response.json()["hospital"]
        self.assertEqual(hospital["adminCustomization"], policy)
        self.assertFalse(hospital["features"]["enableBillingHistory"])
        self.assertFalse(hospital["featureLimits"]["enableBillingHistory"])
        self.assertEqual(hospital["doctor"]["aboutText"], "Physician")
        save_hospital.assert_called_once()

    def test_doctor_creation_preserves_onboarding_record_fields(self):
        with patch("services.doctor_service.save_doctor", side_effect=lambda record: record):
            doctor = create_doctor({
                "hospitalId": "clinic-a",
                "name": "Doctor",
                "shortName": "Doc",
                "regNo": "REG-123",
                "experienceYears": 12,
                "isPrimary": True,
            })
        self.assertEqual(doctor["shortName"], "Doc")
        self.assertEqual(doctor["regNo"], "REG-123")
        self.assertEqual(doctor["experienceYears"], 12)
        self.assertTrue(doctor["isPrimary"])

    def test_doctor_and_patient_onboarding_requires_hospital_scope(self):
        with patch("routes.hospital.onboard", new_callable=AsyncMock, return_value={"status": "success"}) as onboard, \
             patch("routes.hospital.create_doctor", return_value={"id": "doc-a"}) as create:
            for target in ("patient",):
                path = f"/onboard?target={target}"
                self.assertEqual(self.client.post(path, json={"hospital_id": "clinic-b"}).status_code, 403)
                self.assertEqual(self.client.post(path, json={}).status_code, 400)
                self.assertEqual(self.client.post(path, json={"hospital_id": "clinic-a", "hospitalId": "clinic-b"}).status_code, 400)
                self.assertEqual(self.client.post(path, json={"hospital_id": "clinic-a"}).status_code, 200)
            onboard.assert_awaited()
            doctor = {"hospital_id": "clinic-b", "name": "Doctor", "email": "doctor@example.test"}
            self.assertEqual(self.client.post("/doctors", json=doctor).status_code, 403)
            doctor["hospital_id"] = "clinic-a"
            self.assertEqual(self.client.post("/doctors", json=doctor).status_code, 200)
            create.assert_called_once()

    def test_doctor_account_onboarding_is_blocked_until_roles_are_separate(self):
        with patch("routes.hospital.onboard", new_callable=AsyncMock) as onboard:
            response = self.client.post("/onboard?target=doctor", json={"hospital_id": "clinic-a"})
            self.assertEqual(response.status_code, 503)
            onboard.assert_not_awaited()

    def test_lead_doctor_profile_does_not_create_admin_invitation(self):
        with patch("services.onboarding_service.create_doctor", side_effect=lambda record: record), \
             patch("services.onboarding_service.create_user_invite") as invite, \
             patch("services.onboarding_service.record_audit_entry"):
            result = asyncio.run(_onboard_doctor({
                "hospital_id": "clinic-a",
                "email": "doctor@example.test",
                "name": "Doctor",
            }, "superadmin@example.test"))
            self.assertEqual(result["doctor"]["hospitalId"], "clinic-a")
            self.assertIsNone(result["invite"])
            self.assertIsNone(result["invite_url"])
            invite.assert_not_called()

    def test_real_direct_patient_registration_is_unavailable(self):
        with patch("routes.hospital.settings.USE_MOCK_DATA", False), \
             patch("routes.hospital.onboard", new_callable=AsyncMock) as onboard:
            response = self.client.post("/onboard?target=patient", json={"hospital_id": "clinic-a", "password": "Password123"})
            self.assertEqual(response.status_code, 503)
            onboard.assert_not_awaited()

    def test_doctor_update_requires_assignment_and_delegation(self):
        doctor = {"id": "doc-a", "hospitalId": "clinic-a"}
        with patch("routes.hospital.get_doctor", return_value=doctor), patch("routes.hospital.save_doctor"):
            self.assertEqual(self.client.put("/doctors/doc-a", json={"name": "Updated"}).status_code, 403)
            self.hospital["adminCustomization"]["sections"].append("doctor")
            self.user["hospital_id"] = "clinic-b"
            self.assertEqual(self.client.put("/doctors/doc-a", json={"name": "Updated"}).status_code, 403)
            self.user["hospital_id"] = "clinic-a"
            self.assertEqual(self.client.put("/doctors/not-found", json={"name": "Updated"}).status_code, 404)

    def test_doctor_update_cannot_reassign_identity_or_partner(self):
        self.hospital["adminCustomization"]["sections"].append("doctor")
        doctor = {"id": "doc-a", "hospitalId": "clinic-a", "name": "Original"}
        hospitals = [self.hospital, {"id": "clinic-b"}]
        with patch("services.doctor_service.get_all_doctors", side_effect=lambda: [copy.deepcopy(doctor)]), \
             patch("routes.hospital.get_all_hospitals", side_effect=lambda: copy.deepcopy(hospitals)), \
             patch("routes.hospital.get_hospital", side_effect=lambda hospital_id: {"id": hospital_id}), \
             patch("routes.hospital.save_doctor") as save:
            for role, path in (
                ("admin", "/doctors/doc-a"),
                ("super_admin", "/super-admin/hospitals/clinic-a/doctors/doc-a"),
            ):
                self.user = {"role": role, "hospital_id": "clinic-a"}
                for field, value in (("id", "doc-b"), ("hospitalId", "clinic-b"), ("hospital_id", "clinic-b")):
                    with self.subTest(role=role, field=field):
                        response = self.client.put(path, json={field: value, "name": "Changed"})
                        self.assertEqual(response.status_code, 422)
                        save.assert_not_called()
                        self.assertEqual(doctor["name"], "Original")
                response = self.client.put(path, json={"name": "Updated"})
                self.assertEqual(response.status_code, 200)
                self.assertEqual(save.call_args.args[0]["hospitalId"], "clinic-a")
                self.assertEqual(save.call_args.args[0]["name"], "Updated")
                save.reset_mock()

    def test_customization_cannot_reassign_doctor_to_another_partner(self):
        self.hospital["adminCustomization"]["sections"].append("doctor")
        with patch("routes.hospital.update_hospital_customization") as update:
            for field in ("hospitalId", "hospital_id"):
                with self.subTest(field=field):
                    response = self.client.put("/hospitals/clinic-a/customization", json={
                        "doctor": {"id": "doc-a", field: "clinic-b"},
                    })
                    self.assertEqual(response.status_code, 422)
                    update.assert_not_called()

    def test_customization_service_rejects_doctor_reassignment_before_loading_data(self):
        with patch("services.hospital_service.get_hospital") as get_hospital, \
             patch("services.hospital_service.save_hospital") as save_hospital, \
             patch("services.hospital_service.get_doctor") as get_doctor, \
             patch("services.hospital_service.save_doctor") as save_doctor:
            for field in ("hospitalId", "hospital_id"):
                with self.subTest(field=field), self.assertRaisesRegex(ValueError, "assignment"):
                    update_hospital_customization("clinic-a", {"doctor": {"id": "doc-a", field: "clinic-b"}})
            get_hospital.assert_not_called()
            save_hospital.assert_not_called()
            get_doctor.assert_not_called()
            save_doctor.assert_not_called()

    def test_customization_sync_preserves_doctor_identity(self):
        hospital = {"id": "clinic-a", "doctor": {"id": "doc-a", "name": "Original"}}
        doctor = {"id": "doc-a", "licenseId": "license-a", "hospitalId": "clinic-a", "name": "Original"}
        with patch("services.hospital_service.get_hospital", return_value=hospital), \
             patch("services.hospital_service.save_hospital", side_effect=lambda record: record), \
             patch("services.hospital_service.get_doctor", return_value=doctor), \
             patch("services.hospital_service.save_doctor") as save:
            updated = update_hospital_customization("clinic-a", {"doctor": {"id": "license-a", "name": "Updated"}})
            self.assertEqual(save.call_args.args[0]["id"], "doc-a")
            self.assertEqual(save.call_args.args[0]["hospitalId"], "clinic-a")
            self.assertEqual(save.call_args.args[0]["name"], "Updated")
            self.assertEqual(updated["doctor"]["id"], "doc-a")

    def test_password_login_includes_only_existing_hospital_assignment(self):
        account = {"id": "admin-1", "name": "Admin", "email": "admin@example.com", "role": "admin", "hash": "x", "salt": "x"}
        with patch("services.auth_service._load_accounts", return_value={"admin@example.com": account}), \
             patch("services.auth_service.verify_password", return_value=True), \
             patch("services.auth_service.generate_local_jwt", side_effect=lambda profile: profile):
            profile, claims = authenticate_user("admin@example.com", "password")
            self.assertIsNone(profile["hospital_id"])
            account["hospital_id"] = "clinic-a"
            profile, claims = authenticate_user("admin@example.com", "password")
            self.assertEqual(profile["hospital_id"], "clinic-a")
            self.assertEqual(claims["hospital_id"], "clinic-a")
