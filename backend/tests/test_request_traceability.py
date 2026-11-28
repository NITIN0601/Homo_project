import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import main
from fastapi.testclient import TestClient


class TestRequestTraceability(unittest.TestCase):
    def test_request_id_is_returned_and_recorded_with_trace_id(self):
        request_id = "12345678-1234-4123-8123-123456789abc"
        with patch("core.audit.record_audit_entry") as record:
            response = TestClient(main.app).get("/api/v1/health", headers={"X-Request-ID": request_id})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["X-Request-ID"], request_id)
        entry = record.call_args.args[0]
        self.assertEqual(entry["request_id"], request_id)
        self.assertEqual(entry["trace_id"], response.headers["X-Trace-ID"])

    def test_invalid_request_id_is_not_logged_or_reflected(self):
        with patch("core.audit.record_audit_entry") as record:
            response = TestClient(main.app).get("/api/v1/health", headers={"X-Request-ID": "invalid@clinic.test"})
        self.assertNotIn("X-Request-ID", response.headers)
        self.assertIsNone(record.call_args.args[0]["request_id"])

    def test_unhandled_error_links_incident_and_request_id(self):
        @main.app.get("/api/v1/test-synthetic-fault")
        async def synthetic_fault():
            raise RuntimeError("synthetic private detail")

        request_id = "12345678-1234-4123-8123-123456789abc"
        with patch("core.audit.record_audit_entry"), patch("core.audit.trigger_admin_alert"), patch(
            "main.record_audit_entry"
        ) as record, patch("main.record_crash_report"):
            response = TestClient(main.app, raise_server_exceptions=False).get(
                "/api/v1/test-synthetic-fault", headers={"X-Request-ID": request_id}
            )
        self.assertEqual(response.status_code, 500)
        self.assertEqual(response.headers["X-Request-ID"], request_id)
        entry = record.call_args.args[0]
        self.assertEqual(entry["request_id"], request_id)
        self.assertEqual(entry["trace_id"], response.headers["X-Trace-ID"])
        self.assertEqual(entry["incident_id"], response.json()["incident_id"])

    def test_failed_crash_report_write_is_not_reported_as_success(self):
        payload = {
            "incident_id": "inc-synthetic",
            "timestamp": "2026-01-01T00:00:00Z",
            "error_name": "Error",
            "error_message": "Synthetic failure",
        }
        with tempfile.TemporaryDirectory() as directory, patch("core.audit.record_audit_entry"), patch(
            "core.audit.trigger_admin_alert"
        ), patch("routes.telemetry.CRASH_LOG_FILE", Path(directory)):
            response = TestClient(main.app).post("/api/v1/telemetry/report", json=payload)
        self.assertEqual(response.status_code, 500)

    def test_crash_report_links_the_original_api_request(self):
        request_id = "12345678-1234-4123-8123-123456789abc"
        payload = {
            "incident_id": "inc-synthetic",
            "request_id": request_id,
            "timestamp": "2026-01-01T00:00:00Z",
            "error_name": "Error",
            "error_message": "Synthetic failure",
        }
        with patch("core.audit.record_audit_entry"), patch("routes.telemetry.record_crash_report") as report, patch(
            "routes.telemetry.record_audit_entry"
        ) as audit:
            response = TestClient(main.app).post("/api/v1/telemetry/report", json=payload)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(report.call_args.args[0]["request_id"], request_id)
        self.assertEqual(audit.call_args.args[0]["request_id"], request_id)


if __name__ == "__main__":
    unittest.main()
