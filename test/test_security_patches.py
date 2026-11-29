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
from pathlib import Path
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
            for user, expected in (
                ({"role": "admin", "hospital_id": "default"}, ["default-record"]),
                ({"role": "admin"}, []),
            ):
                headers = {
                    "Authorization": "Bearer " + create_access_token(user),
                    "X-Hospital-ID": "clinic-b",
                }
                for path in ("/api/v1/consultation-invoices", "/api/v1/orders"):
                    with self.subTest(user=user, path=path):
                        response = client.get(path, headers=headers)
                        self.assertEqual(response.status_code, 200)
                        self.assertEqual([item["id"] for item in response.json()], expected)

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


if __name__ == "__main__":
    unittest.main()

