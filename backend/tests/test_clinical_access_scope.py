import unittest
from unittest.mock import AsyncMock, patch

from core.security import create_access_token, get_current_user
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient
from routes.clinical_records import router


class TestClinicalAccessScope(unittest.TestCase):
    def setUp(self):
        app = FastAPI()
        app.include_router(router)
        self.user = {"role": "admin", "hospital_id": "clinic-a"}
        app.dependency_overrides[get_current_user] = lambda: self.user

        @app.middleware("http")
        async def tenant_header(request: Request, call_next):
            request.state.hospital_id = request.headers.get("X-Hospital-ID")
            return await call_next(request)

        self.client = TestClient(app)
        self.summaries = {
            "patient-a": {"hospitalId": "clinic-a"},
            "patient-b": {"hospitalId": "clinic-b"},
            "patient-unassigned": {},
        }

    def test_staff_cannot_select_another_hospital(self):
        with patch("routes.clinical_records.get_all_visit_summaries", return_value=self.summaries):
            response = self.client.get("/visit-summaries", headers={"X-Hospital-ID": "clinic-b"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(list(response.json()), ["patient-a"])

    def test_unassigned_admin_and_unknown_role_are_denied(self):
        with patch("routes.clinical_records.get_all_visit_summaries", return_value=self.summaries):
            for user in ({"role": "admin"}, {"role": "nurse", "hospital_id": "clinic-a"}):
                self.user = user
                self.assertEqual(self.client.get("/visit-summaries").status_code, 403)

    def test_patient_sees_only_own_file(self):
        self.user = {"role": "patient", "id": "patient-a"}
        with patch("routes.clinical_records.get_all_visit_summaries", return_value=self.summaries):
            response = self.client.get("/visit-summaries")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(list(response.json()), ["patient-a"])

    def test_super_admin_cannot_list_clinical_files(self):
        self.user = {"role": "super_admin"}
        with patch("routes.clinical_records.get_all_visit_summaries", return_value=self.summaries):
            response = self.client.get("/visit-summaries")
        self.assertEqual(response.status_code, 403)

    def test_patient_timeline_requires_valid_authorization(self):
        with patch("routes.clinical_records.get_patient_medical_file", return_value={"patientId": "patient-a"}) as fetch:
            for headers in ({}, {"Authorization": "Basic test"}, {"Authorization": "Bearer invalid"}):
                with patch("routes.clinical_records.verify_access_token", return_value=None):
                    self.assertEqual(self.client.get("/patients/patient-a/visits", headers=headers).status_code, 401)
            fetch.assert_not_called()
            with patch("routes.clinical_records.verify_access_token", return_value={"role": "patient", "id": "patient-a"}):
                self.assertEqual(self.client.get("/patients/patient-a/visits", headers={"Authorization": "Bearer valid"}).status_code, 200)
                self.assertEqual(self.client.get("/patients/patient-b/visits", headers={"Authorization": "Bearer valid"}).status_code, 403)

    def test_admin_patient_access_fails_closed_without_trusted_mapping(self):
        with patch("routes.clinical_records.settings.USE_MOCK_DATA", False), \
             patch("routes.clinical_records.verify_access_token", return_value={"role": "admin", "hospital_id": "clinic-a"}), \
             patch("routes.clinical_records.get_patient_medical_file") as fetch:
            response = self.client.get("/patients/patient-b/visits", headers={"Authorization": "Bearer valid"})
            self.assertEqual(response.status_code, 503)
            fetch.assert_not_called()

    def test_patient_cannot_write_visit_or_access_another_patient(self):
        with patch("routes.clinical_records.settings.USE_MOCK_DATA", True), \
             patch("routes.clinical_records.verify_access_token", return_value={"role": "patient", "id": "patient-a"}), \
             patch("routes.clinical_records.save_visit_summary") as save:
            response = self.client.post("/visit-summaries", headers={"Authorization": "Bearer valid"}, json={"patientId": "patient-a"})
            self.assertEqual(response.status_code, 403)
            save.assert_not_called()

    def test_scoped_staff_with_manage_permission_can_write_synthetic_visit(self):
        user = {"role": "staff", "id": "staff-a", "hospital_id": "clinic-a",
                "permissions": ["clinical.records.manage"]}
        with patch("routes.clinical_records.settings.USE_MOCK_DATA", True), \
             patch("routes.clinical_records.verify_access_token", return_value=user), \
             patch("routes.clinical_records.get_patient_medical_file", return_value={"hospitalId": "clinic-a"}), \
             patch("routes.clinical_records.save_visit_summary", return_value={}) as save, \
             patch("routes.clinical_records.record_clinical_audit_event"):
            response = self.client.post("/visit-summaries", headers={"Authorization": "Bearer valid"}, json={"patientId": "patient-a"})
            self.assertEqual(response.status_code, 200)
            save.assert_called_once()

    def test_patient_timeline_is_unavailable_without_durable_storage(self):
        with patch("routes.clinical_records.settings.USE_MOCK_DATA", False), \
             patch("routes.clinical_records.verify_access_token", return_value={"role": "patient", "id": "patient-a"}), \
             patch("routes.clinical_records.get_patient_medical_file") as fetch:
            response = self.client.get("/patients/patient-a/visits", headers={"Authorization": "Bearer valid"})
            self.assertEqual(response.status_code, 503)
            fetch.assert_not_called()

    def test_real_recordings_and_prescription_upload_are_unavailable(self):
        self.user["permissions"] = ["clinical.records.read", "clinical.records.manage"]
        with patch("routes.clinical_records.settings.USE_MOCK_DATA", False), \
             patch("routes.clinical_records.verify_access_token", return_value=self.user), \
             patch("routes.clinical_records.save_visit_summary") as save:
            self.assertEqual(self.client.get("/recordings/test/verify-watermark").status_code, 503)
            self.assertEqual(self.client.get("/recordings/test").status_code, 503)
            self.assertEqual(self.client.delete("/recordings/test").status_code, 503)
            self.assertEqual(
                self.client.post(
                    "/patients/patient-a/upload-prescription",
                    headers={"Authorization": "Bearer valid"},
                ).status_code,
                503,
            )
            save.assert_not_called()

    def test_legacy_patient_record_list_is_unavailable_in_real_mode(self):
        with patch("routes.clinical_records.settings.USE_MOCK_DATA", False), \
             patch("routes.clinical_records.fetch_patient_records") as fetch:
            self.assertEqual(self.client.get("/patient-records").status_code, 503)
            fetch.assert_not_called()

    def test_clinical_token_verification_uses_the_canonical_verifier(self):
        patient = {"id": "patient-a", "role": "patient"}
        valid = create_access_token(patient)
        expired = create_access_token(patient, expires_minutes=-1)
        pending = create_access_token({**patient, "mfa_pending": True})
        records = [{"patient_id": "patient-a"}, {"patient_id": "patient-b"}]
        with patch("routes.clinical_records.settings.USE_MOCK_DATA", True), \
             patch("core.security.is_token_revoked", return_value=False) as revoked, \
             patch("routes.clinical_records.fetch_patient_records", new_callable=AsyncMock, return_value=records):
            for case, token in (("invalid", "invalid"), ("tampered", valid + "x"),
                                ("expired", expired), ("mfa_pending", pending)):
                with self.subTest(case=case):
                    headers = {"Authorization": f"Bearer {token}"}
                    self.assertEqual(self.client.get("/patient-records", headers=headers).status_code, 401)
                    self.assertEqual(self.client.post("/prescriptions/upload", headers=headers).status_code, 401)

            headers = {"Authorization": f"Bearer {valid}"}
            response = self.client.get("/patient-records", headers=headers)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()["records"], [records[0]])
            self.assertEqual(self.client.post("/prescriptions/upload", headers=headers).status_code, 503)

            revoked.return_value = True
            self.assertEqual(self.client.get("/patient-records", headers=headers).status_code, 401)
            self.assertEqual(self.client.post("/prescriptions/upload", headers=headers).status_code, 401)


if __name__ == "__main__":
    unittest.main()
