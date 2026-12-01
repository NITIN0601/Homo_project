import unittest
from unittest.mock import AsyncMock, patch

from core.security import get_current_user_optional
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient
from routes import billing, scheduling
from services.doctor_service import get_doctor, get_primary_doctor
from services.hospital_service import get_hospital


class TestTenantResolution(unittest.TestCase):
    def test_unknown_or_inactive_hospital_does_not_fall_back_to_another_tenant(self):
        hospitals = [
            {"id": "clinic-a", "isActive": True},
            {"id": "clinic-b", "isActive": False},
        ]
        with patch("services.hospital_service.get_all_hospitals", return_value=hospitals):
            with self.assertRaisesRegex(ValueError, "not found"):
                get_hospital("missing")
            with self.assertRaisesRegex(ValueError, "inactive"):
                get_hospital("clinic-b")

    def test_doctor_lookup_enforces_tenant_and_never_falls_back(self):
        doctors = [
            {"id": "doctor-a", "hospitalId": "clinic-a", "isActive": True},
            {"id": "doctor-b", "hospitalId": "clinic-b", "isActive": True},
        ]
        with patch("services.doctor_service.get_all_doctors", return_value=doctors), patch(
            "services.doctor_service.settings.USE_MOCK_DATA", False
        ):
            self.assertIsNone(get_doctor("doctor-a", hospital_id="clinic-b"))
            self.assertIsNone(get_doctor("missing", hospital_id="clinic-a"))
            self.assertIsNone(get_primary_doctor("clinic-c"))


class TestTenantScopedListReads(unittest.TestCase):
    def setUp(self):
        self.user = {"role": "patient", "id": "patient-a", "hospital_id": "clinic-a"}
        app = FastAPI()
        app.include_router(billing.router)
        app.include_router(scheduling.router)
        app.dependency_overrides[get_current_user_optional] = lambda: self.user

        @app.middleware("http")
        async def tenant_header(request: Request, call_next):
            request.state.hospital_id = request.headers.get("X-Hospital-ID")
            return await call_next(request)

        self.client = TestClient(app)
        records = [
            {"id": "a", "hospitalId": "clinic-a", "patientId": "patient-a", "userId": "patient-a"},
            {"id": "b", "hospitalId": "clinic-b", "patientId": "patient-a", "userId": "patient-a"},
            {"id": "other", "hospitalId": "clinic-a", "patientId": "patient-b", "userId": "patient-b"},
            {"id": "unassigned", "patientId": "patient-a", "userId": "patient-a"},
        ]
        patches = [
            patch("routes.billing.settings.USE_MOCK_DATA", True),
            patch("routes.billing.get_all_invoices", return_value=records),
            patch("routes.billing.get_all_orders", return_value=records),
            patch("routes.scheduling.get_all_appointments", return_value=records),
            patch("routes.scheduling.fetch_appointments_from_supabase", new_callable=AsyncMock, return_value=[]),
        ]
        for item in patches:
            item.start()
            self.addCleanup(item.stop)

    def test_unassigned_patient_cannot_select_tenant_with_header(self):
        for assignment in (None, "", " "):
            self.user["hospital_id"] = assignment
            for path in ("/appointments", "/consultation-invoices", "/orders"):
                with self.subTest(assignment=assignment, path=path):
                    response = self.client.get(path, headers={"X-Hospital-ID": "clinic-b"})
                    self.assertEqual(response.status_code, 403)

    def test_patient_and_staff_reads_use_assigned_tenant_not_header(self):
        for user in (
            {"role": "patient", "id": "patient-a", "hospital_id": "clinic-a"},
            {"role": "admin", "hospital_id": "clinic-a"},
            {"role": "staff", "hospital_id": "clinic-a",
             "permissions": ["appointments.read", "billing.read", "orders.read"]},
        ):
            self.user = user
            for path in ("/appointments", "/consultation-invoices", "/orders"):
                with self.subTest(role=user["role"], path=path):
                    response = self.client.get(path, headers={"X-Hospital-ID": "clinic-b"})
                    self.assertEqual(response.status_code, 200)
                    expected = ["a"] if user["role"] == "patient" else ["a", "other"]
                    self.assertEqual([item["id"] for item in response.json()], expected)

    def test_unknown_role_is_not_treated_as_a_patient(self):
        self.user = {"role": "unknown", "id": "patient-a", "hospital_id": "clinic-a"}
        for path in ("/appointments", "/consultation-invoices", "/orders"):
            with self.subTest(path=path):
                self.assertEqual(self.client.get(path).status_code, 403)

    def test_staff_without_read_permission_is_not_treated_as_a_patient(self):
        self.user = {"role": "staff", "id": "patient-a", "hospital_id": "clinic-a", "permissions": []}
        for path in ("/appointments", "/consultation-invoices", "/orders"):
            with self.subTest(path=path):
                self.assertEqual(self.client.get(path).status_code, 403)

    def test_anonymous_and_super_admin_list_behavior_is_preserved(self):
        for user, expected in ((None, []), ({"role": "super_admin"}, ["a", "b", "other", "unassigned"])):
            self.user = user
            for path in ("/appointments", "/consultation-invoices", "/orders"):
                with self.subTest(user=user, path=path):
                    response = self.client.get(path)
                    self.assertEqual(response.status_code, 200)
                    self.assertEqual([item["id"] for item in response.json()], expected)


if __name__ == "__main__":
    unittest.main()
