"""
Unit Tests for Location-to-Currency Resolution and Dynamic Country Billing.
"""

import asyncio
import json
import unittest
import uuid
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from core.currency_utils import (
    currency_catalog,
    format_currency,
    infer_currency_from_country,
    resolve_facility_currency,
)
from core.security import get_current_user, require_super_admin_role
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from routes.billing import router as billing_router
from routes.hospital import router, update_hospital_details_endpoint
from services.doctor_service import DOCTORS_FILE, get_all_doctors
from services.hospital_service import HOSPITALS_FILE, get_all_hospitals, save_json
from services.onboarding_service import onboard


class TestCurrencyLocationResolution(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._directory = TemporaryDirectory()
        cls._data_dir = patch("services.data_store.BACKEND_DATA_DIR", Path(cls._directory.name))
        cls._data_dir.start()
        cls._audit = patch("services.onboarding_service.record_audit_entry")
        cls._audit.start()

    @classmethod
    def tearDownClass(cls):
        cls._audit.stop()
        cls._data_dir.stop()
        cls._directory.cleanup()
    def test_infer_currency_for_major_countries(self):
        # India -> INR
        curr = infer_currency_from_country("India")
        self.assertEqual(curr["code"], "INR")
        self.assertEqual(curr["symbol"], "₹")

        # USA -> USD
        curr_usa = infer_currency_from_country("USA")
        self.assertEqual(curr_usa["code"], "USD")
        self.assertEqual(curr_usa["symbol"], "$")

        curr_us = infer_currency_from_country("United States")
        self.assertEqual(curr_us["code"], "USD")

        # UK -> GBP
        curr_uk = infer_currency_from_country("United Kingdom")
        self.assertEqual(curr_uk["code"], "GBP")
        self.assertEqual(curr_uk["symbol"], "£")

        # UAE -> AED
        curr_uae = infer_currency_from_country("United Arab Emirates")
        self.assertEqual(curr_uae["code"], "AED")
        self.assertEqual(curr_uae["symbol"], "AED")
        self.assertEqual(infer_currency_from_country("Qatar")["code"], "QAR")
        self.assertEqual(infer_currency_from_country("Saudi Arabia")["code"], "SAR")

        # Eurozone
        curr_de = infer_currency_from_country("Germany")
        self.assertEqual(curr_de["code"], "EUR")
        self.assertEqual(curr_de["symbol"], "€")

        curr_fr = infer_currency_from_country("France")
        self.assertEqual(curr_fr["code"], "EUR")

        # Australia, Canada, Singapore
        self.assertEqual(infer_currency_from_country("Canada")["code"], "CAD")
        self.assertEqual(infer_currency_from_country("Australia")["code"], "AUD")
        self.assertEqual(infer_currency_from_country("Singapore")["code"], "SGD")

    def test_fallback_currency(self):
        for country in ("", None, "Atlantis", "BT", "PA"):
            self.assertIsNone(infer_currency_from_country(country))
            with self.assertRaises(ValueError):
                resolve_facility_currency(country, None)
        self.assertEqual(resolve_facility_currency("BT", "BTN")["code"], "BTN")
        with self.assertRaises(ValueError):
            resolve_facility_currency("IN", "ZZZ")

    def test_demo_catalog_matches_backend_babel_catalog(self):
        root = Path(__file__).resolve().parents[2]
        catalog_file = root / "frontend/src/core/config/currencyCatalog.generated.json"
        self.assertEqual(json.loads(catalog_file.read_text(encoding="utf-8")), currency_catalog())
        self.assertEqual(infer_currency_from_country("BRA")["code"], "BRL")

    def test_currency_catalog_refreshes_when_active_currencies_change(self):
        with patch("core.currency_utils.date") as clock:
            clock.today.return_value = date(2022, 1, 1)
            before = currency_catalog()
            self.assertEqual(infer_currency_from_country("HR")["code"], "HRK")
            clock.today.return_value = date(2024, 1, 1)
            after = currency_catalog()
            self.assertEqual(infer_currency_from_country("HR")["code"], "EUR")
        before_croatia = next(country for country in before["countries"] if country["code"] == "HR")
        after_croatia = next(country for country in after["countries"] if country["code"] == "HR")
        self.assertEqual(before_croatia["currencies"], ["HRK"])
        self.assertEqual(after_croatia["currencies"], ["EUR"])

    def test_currency_catalog_api_matches_backend(self):
        app = FastAPI()
        app.include_router(router, prefix="/api/v1")
        with TestClient(app) as client:
            response = client.get("/api/v1/currency-options")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), currency_catalog())

    def test_onboard_and_invoice_api_use_same_currency(self):
        app = FastAPI()
        app.include_router(router, prefix="/api/v1")
        app.include_router(billing_router, prefix="/api/v1")
        app.dependency_overrides[require_super_admin_role] = lambda: {"role": "super_admin", "email": "admin@example.test"}
        app.dependency_overrides[get_current_user] = lambda: {"role": "admin", "hospital_id": "currency-test-clinic"}
        with patch("routes.billing.settings.USE_MOCK_DATA", True), TestClient(app) as client:
            response = client.post("/api/v1/super-admin/onboard-hospital", json={
                "id": "currency-test-clinic", "name": "Clinic",
                "country": "Brazil", "doctor_name": "Doctor",
                "doctor_email": "doctor@example.test", "doctor_consultation_fee": 100,
            })
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json()["hospital"]["currency"], "BRL")
            invoice = client.post("/api/v1/consultation-invoices", json={
                "id": "currency-test-invoice",
                "patientId": "patient", "patientName": "Patient", "doctorName": "Doctor",
                "amount": 100, "description": "Consultation",
            })
            self.assertEqual(invoice.status_code, 200, invoice.text)
            self.assertEqual(invoice.json()["currency"], "BRL")
            self.assertEqual(invoice.json()["hospital_id"], "currency-test-clinic")
            duplicate = client.post("/api/v1/consultation-invoices", json={
                "id": "currency-test-invoice", "patientId": "patient",
                "patientName": "Patient", "doctorName": "Doctor",
                "amount": 200, "description": "Consultation",
            })
            self.assertEqual(duplicate.status_code, 409)

    def test_format_currency(self):
        self.assertEqual(format_currency(750, "INR", "₹"), "₹750")
        self.assertEqual(format_currency(120, "USD", "$"), "$120")
        self.assertEqual(format_currency(1500, "GBP", "£"), "£1,500")
        self.assertEqual(format_currency(350, "AED", "AED"), "AED 350")
        self.assertEqual(format_currency(100.5, "USD", "$"), "$100.50")

    def test_onboarding_assigns_local_currency(self):
        # US facility onboarding
        unique_id = f"manhattan-care-{uuid.uuid4().hex[:6]}"
        payload = {
            "id": unique_id,
            "name": "Manhattan Integrative Care",
            "country": "United States",
            "holidayCalendar": {"countryId": "usa", "languageCode": "en"},
            "state": "New York",
            "city": "New York",
            "doctor_name": "Dr. Sarah Jenkins",
            "doctor_email": "sarah.jenkins@manhattancare.com",
            "consultation_fee": 150,
        }
        res = asyncio.run(onboard("hospital", payload, actor_email="superadmin@health.org"))
        tenant = res.get("hospital", {})
        try:
            self.assertEqual(tenant.get("currency"), "USD")
            self.assertEqual(tenant.get("currencySymbol"), "$")
        finally:
            hospitals = [h for h in get_all_hospitals() if h.get("id") != unique_id]
            save_json(HOSPITALS_FILE, hospitals)

            doctors = [d for d in get_all_doctors() if d.get("hospitalId") != unique_id]
            save_json(DOCTORS_FILE, doctors)

class TestFacilityCurrencyUpdates(unittest.IsolatedAsyncioTestCase):
    async def test_country_update_recalculates_automatic_currency_and_preserves_address(self):
        hospital = {
            "id": "clinic", "currency": "INR", "currencySymbol": "₹", "currencyOverride": None,
            "contact": {"address": {"country": "India", "city": "Delhi"}},
        }
        with patch("routes.hospital._exact_hospital", return_value=hospital), \
             patch("routes.hospital.save_hospital"):
            await update_hospital_details_endpoint("clinic", {"contact": {"address": {"country": "Japan"}}}, {})
        self.assertEqual(hospital["currency"], "JPY")
        self.assertEqual(hospital["contact"]["address"]["city"], "Delhi")

    async def test_legacy_currency_is_preserved_and_direct_currency_write_rejected(self):
        hospital = {
            "id": "legacy", "currency": "USD", "currencySymbol": "$",
            "contact": {"address": {"country": "India"}},
        }
        with patch("routes.hospital._exact_hospital", return_value=hospital), \
             patch("routes.hospital.save_hospital"):
            await update_hospital_details_endpoint("legacy", {"contact": {"address": {"city": "Delhi"}}}, {})
            self.assertEqual(hospital["currency"], "USD")
            with self.assertRaises(HTTPException):
                await update_hospital_details_endpoint("legacy", {"currency": "EUR"}, {})

    async def test_override_can_be_set_and_cleared(self):
        hospital = {
            "id": "clinic", "currency": "INR", "currencySymbol": "₹", "currencyOverride": None,
            "contact": {"address": {"country": "India"}},
        }
        with patch("routes.hospital._exact_hospital", return_value=hospital), \
             patch("routes.hospital.save_hospital"):
            await update_hospital_details_endpoint("clinic", {"currencyOverride": "USD"}, {})
            self.assertEqual(hospital["currency"], "USD")
            await update_hospital_details_endpoint("clinic", {"currencyOverride": None}, {})
            self.assertEqual(hospital["currency"], "INR")


if __name__ == "__main__":
    unittest.main()
