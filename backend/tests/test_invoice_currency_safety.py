import unittest
from html.parser import HTMLParser
from unittest.mock import patch

from core.security import get_current_user
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from routes.billing import create_invoice_endpoint, router, update_invoice_endpoint
from schemas.billing import CreateConsultationInvoiceRequest, UpdateConsultationInvoiceRequest
from starlette.requests import Request


class TestInvoiceCurrencySafety(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.invoice_store = patch("routes.billing.get_all_invoices", return_value=[])
        self.invoice_store.start()
        self.addCleanup(self.invoice_store.stop)

    async def test_amount_uses_babel_currency_precision(self):
        request = Request({"type": "http", "method": "POST", "path": "/", "headers": []})
        payload = CreateConsultationInvoiceRequest(
            patientId="patient", patientName="Patient", doctorName="Doctor",
            amount=100.5, description="Consultation",
        )
        with patch("routes.billing.settings.USE_MOCK_DATA", True), \
             patch("routes.billing.get_hospital", return_value={"id": "clinic", "currency": "JPY", "currencySymbol": "¥"}), \
             patch("routes.billing.save_invoice") as save:
            with self.assertRaises(HTTPException) as error:
                await create_invoice_endpoint(request, payload, {"role": "admin", "hospital_id": "clinic"})
            self.assertEqual(error.exception.status_code, 422)
            self.assertIn("0 decimal places", error.exception.detail)
            save.assert_not_called()

    async def test_missing_partner_currency_does_not_default_to_inr(self):
        request = Request({"type": "http", "method": "POST", "path": "/", "headers": []})
        payload = CreateConsultationInvoiceRequest(
            patientId="patient", patientName="Patient", doctorName="Doctor",
            amount=100, description="Consultation",
        )
        with patch("routes.billing.settings.USE_MOCK_DATA", True), \
             patch("routes.billing.get_hospital", return_value={"id": "clinic"}), \
             patch("routes.billing.save_invoice") as save:
            with self.assertRaises(HTTPException) as error:
                await create_invoice_endpoint(request, payload, {"role": "admin", "hospital_id": "clinic"})
            self.assertEqual(error.exception.status_code, 422)
            save.assert_not_called()

    async def test_override_requires_delegation_and_confirmation(self):
        request = Request({"type": "http", "method": "POST", "path": "/", "headers": []})
        hospital = {
            "id": "clinic", "currency": "INR", "currencySymbol": "₹",
            "featureLimits": {"allowInvoiceCurrencyOverride": True},
            "features": {"allowInvoiceCurrencyOverride": True},
        }
        staff = {"role": "staff", "hospital_id": "clinic", "permissions": ["billing.manage", "billing.currency.override"]}
        base = {"patientId": "patient", "patientName": "Patient", "doctorName": "Doctor",
                "amount": 100, "description": "Consultation", "currency": "USD"}
        with patch("routes.billing.settings.USE_MOCK_DATA", True), \
             patch("routes.billing.get_hospital", return_value=hospital), \
             patch("routes.billing.save_invoice", side_effect=lambda data: data) as save:
            with self.assertRaises(HTTPException) as error:
                await create_invoice_endpoint(request, CreateConsultationInvoiceRequest(**base), staff)
            self.assertEqual(error.exception.status_code, 422)
            confirmed = CreateConsultationInvoiceRequest(**base, currencyAmountConfirmed=True)
            hospital["features"]["allowInvoiceCurrencyOverride"] = False
            with self.assertRaises(HTTPException) as error:
                await create_invoice_endpoint(request, confirmed, staff)
            self.assertEqual(error.exception.status_code, 403)
            hospital["features"]["allowInvoiceCurrencyOverride"] = True
            with self.assertRaises(HTTPException):
                await create_invoice_endpoint(request, confirmed, {**staff, "permissions": ["billing.manage"]})
            hospital["featureLimits"]["allowInvoiceCurrencyOverride"] = False
            with self.assertRaises(HTTPException):
                await create_invoice_endpoint(request, confirmed, {"role": "admin", "hospital_id": "clinic"})
            hospital["featureLimits"]["allowInvoiceCurrencyOverride"] = True
            saved = await create_invoice_endpoint(request, confirmed, staff)
            self.assertEqual((saved["currency"], saved["amount"], saved["hospital_id"]), ("USD", 100, "clinic"))
            self.assertEqual(save.call_count, 1)

    async def test_cross_tenant_override_rejected(self):
        request = Request({"type": "http", "method": "POST", "path": "/", "headers": []})
        payload = CreateConsultationInvoiceRequest(
            patientId="patient", patientName="Patient", doctorName="Doctor", amount=10,
            description="Consultation", currency="USD", currencyAmountConfirmed=True,
            hospital_id="other",
        )
        with patch("routes.billing.settings.USE_MOCK_DATA", True), patch("routes.billing.save_invoice") as save:
            with self.assertRaises(HTTPException) as error:
                await create_invoice_endpoint(request, payload, {"role": "admin", "hospital_id": "clinic"})
            self.assertEqual(error.exception.status_code, 403)
            save.assert_not_called()

    async def test_unavailable_override_is_rejected(self):
        request = Request({"type": "http", "method": "POST", "path": "/", "headers": []})
        payload = CreateConsultationInvoiceRequest(
            patientId="patient", patientName="Patient", doctorName="Doctor",
            amount=100, description="Consultation", currency="USD",
        )
        with patch("routes.billing.settings.USE_MOCK_DATA", True), \
             patch("routes.billing.get_hospital", return_value={"id": "clinic", "currency": "INR", "currencySymbol": "₹"}), \
             patch("routes.billing.save_invoice") as save:
            with self.assertRaises(HTTPException) as error:
                await create_invoice_endpoint(request, payload, {"role": "admin", "hospital_id": "clinic"})
            self.assertEqual(error.exception.status_code, 403)
            save.assert_not_called()

    async def test_existing_invoice_currency_cannot_be_changed(self):
        invoice = {"id": "invoice", "hospital_id": "clinic", "currency": "INR", "currencySymbol": "₹"}
        with patch("routes.billing.settings.USE_MOCK_DATA", True), \
             patch("routes.billing.get_all_invoices", return_value=[invoice]), \
             patch("routes.billing.update_invoice") as update:
            with self.assertRaises(HTTPException) as error:
                await update_invoice_endpoint(
                    "invoice", UpdateConsultationInvoiceRequest(currency="USD"),
                    {"role": "admin", "hospital_id": "clinic"},
                )
            self.assertEqual(error.exception.status_code, 409)
            update.assert_not_called()


class TestInvoiceCurrencyApi(unittest.TestCase):
    def test_staff_requires_both_billing_and_override_permissions(self):
        app = FastAPI()
        app.include_router(router, prefix="/api/v1")
        user = {"role": "staff", "hospital_id": "clinic", "permissions": ["billing.manage"]}
        app.dependency_overrides[get_current_user] = lambda: user
        hospital = {
            "id": "clinic", "currency": "INR", "currencySymbol": "₹",
            "featureLimits": {"allowInvoiceCurrencyOverride": True},
            "features": {"allowInvoiceCurrencyOverride": True},
        }
        payload = {
            "patientId": "patient", "patientName": "Patient", "doctorName": "Doctor",
            "amount": 12, "description": "Consultation", "currency": "USD",
            "currencyAmountConfirmed": True,
        }
        with TestClient(app) as client, patch("routes.billing.settings.USE_MOCK_DATA", True), \
             patch("routes.billing.get_hospital", return_value=hospital), \
             patch("routes.billing.get_all_invoices", return_value=[]), \
             patch("routes.billing.save_invoice", side_effect=lambda data: data):
            self.assertEqual(client.post("/api/v1/consultation-invoices", json=payload).status_code, 403)
            user["permissions"].append("billing.currency.override")
            response = client.post("/api/v1/consultation-invoices", json=payload)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()["currency"], "USD")
            user["permissions"].remove("billing.manage")
            self.assertEqual(client.post("/api/v1/consultation-invoices", json=payload).status_code, 403)


class InvoiceHtmlParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tags = []
        self.text = []

    def handle_starttag(self, tag, attrs):
        self.tags.append(tag)

    def handle_data(self, data):
        self.text.append(data)


class TestInvoiceExportSafety(unittest.TestCase):
    def test_created_invoice_and_partner_data_are_rendered_as_text(self):
        app = FastAPI()
        app.include_router(router, prefix="/api/v1")
        app.dependency_overrides[get_current_user] = lambda: {"role": "admin", "hospital_id": "clinic"}
        hospital = {
            "id": "clinic", "name": 'Clinic </title><script>alert(1)</script> & Co',
            "currency": "USD", "currencySymbol": "$",
        }
        invoices = []
        payload = {
            "id": "<img src=x onerror=alert(1)>",
            "patientId": "patient", "patientName": "Alice & Bob",
            "doctorName": "Dr. <Example>", "amount": 100,
            "description": "Review & consultation",
        }
        with TestClient(app) as client, patch("routes.billing.settings.USE_MOCK_DATA", True), \
             patch("routes.billing.get_hospital", return_value=hospital), \
             patch("routes.billing.get_all_invoices", return_value=invoices), \
             patch("routes.billing.save_invoice", side_effect=invoices.append):
            created = client.post("/api/v1/consultation-invoices", json=payload)
            self.assertEqual(created.status_code, 200, created.text)
            response = client.get(f"/api/v1/consultation-invoices/{payload['id']}/export")
        self.assertEqual(response.status_code, 200)
        document = InvoiceHtmlParser()
        document.feed(response.text)
        self.assertNotIn("script", document.tags)
        self.assertNotIn("img", document.tags)
        text = " ".join(document.text)
        for value in (hospital["name"], payload["id"], payload["patientName"],
                      payload["doctorName"], payload["description"]):
            self.assertIn(value, text)

    def test_legacy_invoice_fields_are_rendered_as_text(self):
        app = FastAPI()
        app.include_router(router, prefix="/api/v1")
        app.dependency_overrides[get_current_user] = lambda: {"role": "admin", "hospital_id": "clinic"}
        attack = "<svg onload=alert(1)>"
        invoice = {
            "id": "legacy", "hospital_id": "clinic", "date": attack, "status": attack,
            "patientName": attack, "patientEmail": attack, "doctorName": attack,
            "description": attack, "currencySymbol": attack, "amount": attack,
        }
        with TestClient(app) as client, patch("routes.billing.settings.USE_MOCK_DATA", True), \
             patch("routes.billing.get_hospital", return_value={"name": "Clinic"}), \
             patch("routes.billing.get_all_invoices", return_value=[invoice]):
            response = client.get("/api/v1/consultation-invoices/legacy/export")
        self.assertEqual(response.status_code, 200)
        document = InvoiceHtmlParser()
        document.feed(response.text)
        self.assertNotIn("svg", document.tags)
        self.assertIn(attack, " ".join(document.text))
