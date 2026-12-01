"""
Security regression tests for HIPAA PHI and Financial PII protection.
Verifies that:
1. Unauthenticated callers receive an empty list for /api/v1/consultation-invoices.
2. Unauthenticated callers receive an empty list for /api/v1/orders.
3. Unauthenticated mobile clinical records queries are rejected in production mode.
4. Authenticated patient callers only see their own scoped records.
"""

import sys
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

ROOT_DIR = Path(__file__).resolve().parent.parent
BACKEND_DIR = ROOT_DIR / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from core.config import settings
from core.security import create_access_token
from fastapi import FastAPI
from fastapi.testclient import TestClient
from main import app
from routes.billing import router as billing_router
from services import data_store


class TestSecurityPatches(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app)
        cls.patient_token = create_access_token({"sub": "usr-001", "id": "usr-001", "email": "patient@example.com", "role": "patient"})
        cls.patient_headers = {"Authorization": f"Bearer {cls.patient_token}"}

    def test_unauthenticated_invoices_leak_prevented(self):
        """Verifies that an unauthenticated caller gets an empty list, not all invoices."""
        res = self.client.get("/api/v1/consultation-invoices")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json(), [])

    def test_unauthenticated_orders_leak_prevented(self):
        """Verifies that an unauthenticated caller gets an empty list of orders."""
        res = self.client.get("/api/v1/orders")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json(), [])

    def test_default_and_unassigned_admins_cannot_list_other_tenants_billing_data(self):
        test_app = FastAPI()
        test_app.include_router(billing_router, prefix="/api/v1")

        @test_app.middleware("http")
        async def tenant_header(request, call_next):
            request.state.hospital_id = request.headers.get("X-Hospital-ID")
            return await call_next(request)

        client = TestClient(test_app)
        records = [
            {"id": "default-record", "hospital_id": "default"},
            {"id": "other-record", "hospital_id": "clinic-b"},
            {"id": "unassigned-record"},
        ]
        with patch("routes.billing.settings.USE_MOCK_DATA", True), \
             patch("routes.billing.get_all_invoices", return_value=records), \
             patch("routes.billing.get_all_orders", return_value=records):
            for user, expected_status, expected in (
                ({"role": "admin", "hospital_id": "default"}, 200, ["default-record"]),
                ({"role": "admin"}, 403, None),
            ):
                headers = {
                    "Authorization": "Bearer " + create_access_token(user),
                    "X-Hospital-ID": "clinic-b",
                }
                for path in ("/api/v1/consultation-invoices", "/api/v1/orders"):
                    with self.subTest(user=user, path=path):
                        response = client.get(path, headers=headers)
                        self.assertEqual(response.status_code, expected_status)
                        if expected is not None:
                            self.assertEqual([item["id"] for item in response.json()], expected)

    def test_patient_tenant_claim_cannot_be_replaced_by_a_request_header(self):
        test_app = FastAPI()
        test_app.include_router(billing_router, prefix="/api/v1")

        @test_app.middleware("http")
        async def tenant_header(request, call_next):
            request.state.hospital_id = request.headers.get("X-Hospital-ID")
            return await call_next(request)

        client = TestClient(test_app)
        records = [
            {"id": "a", "hospital_id": "clinic-a", "patientId": "patient-a", "userId": "patient-a"},
            {"id": "b", "hospital_id": "clinic-b", "patientId": "patient-a", "userId": "patient-a"},
        ]
        with patch("routes.billing.settings.USE_MOCK_DATA", True), \
             patch("routes.billing.get_all_invoices", return_value=records), \
             patch("routes.billing.get_all_orders", return_value=records):
            for assignment, expected_status in (("clinic-a", 200), (None, 403)):
                token = create_access_token({"role": "patient", "id": "patient-a", "hospital_id": assignment})
                for path in ("/api/v1/consultation-invoices", "/api/v1/orders"):
                    with self.subTest(assignment=assignment, path=path):
                        response = client.get(path, headers={
                            "Authorization": f"Bearer {token}", "X-Hospital-ID": "clinic-b",
                        })
                        self.assertEqual(response.status_code, expected_status)
                        if expected_status == 200:
                            self.assertEqual([item["id"] for item in response.json()], ["a"])

    def test_real_order_creation_is_unavailable_without_persisting(self):
        test_app = FastAPI()
        test_app.include_router(billing_router, prefix="/api/v1")
        client = TestClient(test_app)
        with patch("routes.billing.settings.USE_MOCK_DATA", False), \
             patch("routes.billing.save_order") as save:
            self.assertEqual(client.post("/api/v1/orders", json={}).status_code, 401)
            response = client.post("/api/v1/orders", headers=self.patient_headers, json={})
            self.assertEqual(response.status_code, 503)
            self.assertIn("unavailable", response.json()["detail"])
            save.assert_not_called()

    def test_production_mode_blocks_unauthenticated_mobile_records(self):
        """Verifies that when IS_PRODUCTION is True, unauthenticated access to mobile view is blocked with 401."""
        original_prod = settings.IS_PRODUCTION
        try:
            settings.IS_PRODUCTION = True
            res = self.client.get("/api/v1/patient-records?view=mobile")
            self.assertEqual(res.status_code, 401)
            self.assertIn("Authentication required", res.json().get("detail", ""))
        finally:
            settings.IS_PRODUCTION = original_prod


class TestShipmentTrackingSecurity(unittest.TestCase):
    def setUp(self):
        test_app = FastAPI()
        test_app.include_router(billing_router, prefix="/api/v1")
        self.client = TestClient(test_app)
        self.orders = [
            {
                "id": "order-a", "trackingId": "tracking-a", "hospital_id": "clinic-a",
                "userId": "patient-a", "customerEmail": "patient-a@example.test",
                "status": "dispatched", "courierPartner": "Courier A",
                "trackingSteps": [{"status": "dispatched"}], "estimatedDelivery": "Tomorrow",
            },
            {"id": "order-b", "hospital_id": "clinic-b", "userId": "patient-a", "status": "processing"},
            {"id": "legacy", "userId": "patient-a", "status": "processing"},
            {"id": "legacy-email", "hospital_id": "clinic-a", "customerEmail": "patient-a@example.test"},
        ]
        self.patches = [
            patch("routes.billing.settings.USE_MOCK_DATA", True),
            patch("routes.billing.get_all_orders", side_effect=lambda **kwargs: list(self.orders)),
            patch("routes.billing.save_order", side_effect=self.orders.append),
        ]
        for item in self.patches:
            item.start()
            self.addCleanup(item.stop)

    def headers(self, user):
        return {"Authorization": "Bearer " + create_access_token(user)} if user else {}

    def test_tracking_requires_tenant_scope_and_order_ownership(self):
        cases = [
            (None, "tracking-a", 401),
            ({"role": "patient", "sub": "patient-a", "hospital_id": "clinic-a"}, "tracking-a", 200),
            ({"role": "patient", "sub": "patient-a", "hospital_id": "clinic-a"}, "order-a", 200),
            ({"role": "patient", "sub": "patient-b", "hospital_id": "clinic-a"}, "order-a", 404),
            ({"role": "patient", "sub": "patient-a", "hospital_id": "clinic-a"}, "order-b", 404),
            ({"role": "patient", "sub": "patient-a"}, "order-a", 403),
            ({"role": "admin", "hospital_id": "clinic-a"}, "order-a", 200),
            ({"role": "admin", "hospital_id": "clinic-b"}, "order-a", 404),
            ({"role": "admin"}, "order-a", 403),
            ({"role": "staff", "hospital_id": "clinic-a", "permissions": ["orders.read"]}, "order-a", 200),
            ({"role": "staff", "hospital_id": "clinic-a", "permissions": []}, "order-a", 404),
            ({"role": "super_admin"}, "order-b", 200),
            ({"role": "patient", "sub": "patient-a", "hospital_id": "clinic-a"}, "legacy", 404),
            ({"role": "patient", "sub": "patient-a", "email": "patient-a@example.test", "hospital_id": "clinic-a"}, "legacy-email", 404),
            ({"role": "patient", "sub": "patient-a", "hospital_id": "clinic-a"}, "missing", 404),
        ]
        for user, tracking_id, status in cases:
            with self.subTest(user=user, tracking_id=tracking_id):
                result = self.client.get(f"/api/v1/logistics/track/{tracking_id}", headers=self.headers(user))
                self.assertEqual(result.status_code, status, result.text)
                if status == 200 and tracking_id == "tracking-a":
                    self.assertEqual(result.json()["courierPartner"], "Courier A")
                    self.assertEqual(result.json()["trackingSteps"], [{"status": "dispatched"}])

    def test_created_patient_order_is_bound_to_verified_identity_and_tenant(self):
        user = {"role": "patient", "sub": "patient-a", "email": "patient-a@example.test", "hospital_id": "clinic-a"}
        payload = {
            "id": "created", "hospital_id": "clinic-a", "patientId": "patient-b",
            "customerEmail": "patient-b@example.test",
        }
        response = self.client.post("/api/v1/orders", json=payload, headers=self.headers(user))
        self.assertEqual(response.status_code, 200, response.text)
        saved = response.json()["order"]
        self.assertEqual(saved["hospital_id"], "clinic-a")
        self.assertEqual(saved["userId"], "patient-a")
        self.assertEqual(saved["patientId"], "patient-a")
        self.assertEqual(saved["customerEmail"], "patient-a@example.test")
        self.assertEqual(self.client.get("/api/v1/logistics/track/created", headers=self.headers(user)).status_code, 200)
        other = {"role": "patient", "sub": "patient-b", "email": "patient-b@example.test", "hospital_id": "clinic-a"}
        self.assertEqual(self.client.get("/api/v1/logistics/track/created", headers=self.headers(other)).status_code, 404)
        self.assertEqual(
            self.client.post("/api/v1/orders", json={**payload, "hospital_id": "clinic-b"}, headers=self.headers(user)).status_code,
            403,
        )

    def test_email_only_identity_cannot_assign_another_owner(self):
        user = {"role": "patient", "email": "patient-a@example.test", "hospital_id": "clinic-a"}
        response = self.client.post(
            "/api/v1/orders", json={"id": "email-order", "customerEmail": "patient-b@example.test"},
            headers=self.headers(user),
        )
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["order"]["ownerEmail"], user["email"])
        self.assertEqual(self.client.get("/api/v1/logistics/track/email-order", headers=self.headers(user)).status_code, 200)
        other = {"role": "patient", "email": "patient-b@example.test", "hospital_id": "clinic-a"}
        self.assertEqual(self.client.get("/api/v1/logistics/track/email-order", headers=self.headers(other)).status_code, 404)
        no_identity = {"role": "patient", "hospital_id": "clinic-a"}
        self.assertEqual(self.client.post("/api/v1/orders", json={}, headers=self.headers(no_identity)).status_code, 403)

    def test_real_tracking_is_unavailable_without_durable_storage(self):
        with patch("routes.billing.settings.USE_MOCK_DATA", False):
            user = {"role": "admin", "hospital_id": "clinic-a"}
            self.assertEqual(self.client.get("/api/v1/logistics/track/order-a", headers=self.headers(user)).status_code, 503)


class TestOrderStoreIsolation(unittest.TestCase):
    def test_concurrent_duplicate_ids_cannot_overwrite_an_order(self):
        with TemporaryDirectory() as directory, \
             patch("services.data_store.BACKEND_DATA_DIR", Path(directory)), \
             patch("services.data_store.settings.USE_MOCK_DATA", True):
            def insert(index):
                try:
                    data_store.save_order({"id": "same-id", "userId": f"patient-{index}"})
                    return True
                except data_store.OrderAlreadyExistsError:
                    return False

            with ThreadPoolExecutor(max_workers=4) as executor:
                results = list(executor.map(insert, range(4)))
            self.assertEqual(results.count(True), 1)
            self.assertEqual(len(data_store.get_all_orders(use_cache=False)), 1)

    def test_duplicate_order_api_returns_conflict_without_overwriting(self):
        api = FastAPI()
        api.include_router(billing_router, prefix="/api/v1")
        patient = {"role": "patient", "sub": "patient-a", "hospital_id": "clinic-a"}
        headers = {"Authorization": "Bearer " + create_access_token(patient)}
        with TemporaryDirectory() as directory, TestClient(api) as client, \
             patch("services.data_store.BACKEND_DATA_DIR", Path(directory)), \
             patch("routes.billing.settings.USE_MOCK_DATA", True):
            first = client.post("/api/v1/orders", json={"id": "existing"}, headers=headers)
            self.assertEqual(first.status_code, 200, first.text)
            other = {"role": "patient", "sub": "patient-b", "hospital_id": "clinic-a"}
            other_headers = {"Authorization": "Bearer " + create_access_token(other)}
            duplicate = client.post("/api/v1/orders", json={"id": "existing"}, headers=other_headers)
            self.assertEqual(duplicate.status_code, 409)
            self.assertEqual(client.get("/api/v1/logistics/track/existing", headers=headers).status_code, 200)
            self.assertEqual(client.get("/api/v1/logistics/track/existing", headers=other_headers).status_code, 404)


if __name__ == "__main__":
    unittest.main()

