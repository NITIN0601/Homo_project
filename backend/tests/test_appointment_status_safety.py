import unittest
from contextlib import nullcontext
from unittest.mock import AsyncMock, patch

from core.config import settings
from core.security import create_access_token
from fastapi import FastAPI
from fastapi.testclient import TestClient
from routes import scheduling


class TestAppointmentStatusSafety(unittest.TestCase):
    def setUp(self):
        app = FastAPI()
        app.include_router(scheduling.router)
        self.client = TestClient(app)
        token = create_access_token({
            "id": "staff-a", "role": "admin", "hospital_id": "clinic-a",
            "permissions": ["appointments.manage"],
        })
        self.headers = {"Authorization": f"Bearer {token}"}

    def test_real_mode_does_not_read_or_mutate_split_stores(self):
        appointment = {"id": "apt-a", "hospitalId": "clinic-a", "status": "Confirmed"}
        with patch.object(settings, "USE_MOCK_DATA", False), \
             patch.object(scheduling, "_booking_lock", nullcontext()), \
             patch.object(scheduling, "get_all_appointments", return_value=[appointment]) as read, \
             patch.object(scheduling, "_booking_context", return_value=({"id": "clinic-a"}, [])), \
             patch.object(scheduling, "update_appointment_status", return_value={**appointment, "status": "Cancelled"}) as update, \
             patch.object(scheduling, "update_appointment_status_in_supabase", new=AsyncMock(return_value=None)) as sync:
            for new_status in ("Confirmed", "Pending", "Cancelled", "Completed", "No-Show", "In Consultation"):
                with self.subTest(status=new_status):
                    response = self.client.put(
                        "/appointments/apt-a/status", headers=self.headers, json={"status": new_status},
                    )
                    self.assertEqual(response.status_code, 503)
                    self.assertIn("durable", response.json()["detail"])
        read.assert_not_called()
        update.assert_not_called()
        sync.assert_not_awaited()

    def test_mock_mode_retains_local_status_update(self):
        appointment = {"id": "apt-a", "hospitalId": "clinic-a", "status": "Confirmed"}
        cancelled = {**appointment, "status": "Cancelled"}
        with patch.object(settings, "USE_MOCK_DATA", True), \
             patch.object(scheduling, "_booking_lock", nullcontext()), \
             patch.object(scheduling, "get_all_appointments", return_value=[appointment]), \
             patch.object(scheduling, "_booking_context", return_value=({"id": "clinic-a"}, [])), \
             patch.object(scheduling, "update_appointment_status", return_value=cancelled) as update, \
             patch.object(scheduling, "update_appointment_status_in_supabase", new=AsyncMock(return_value=None)):
            response = self.client.put(
                "/appointments/apt-a/status", headers=self.headers, json={"status": "Cancelled"},
            )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), cancelled)
        update.assert_called_once_with("apt-a", "Cancelled")

    def test_real_mode_still_requires_authorization(self):
        with patch.object(settings, "USE_MOCK_DATA", False):
            response = self.client.put("/appointments/apt-a/status", json={"status": "Cancelled"})
        self.assertEqual(response.status_code, 401)


if __name__ == "__main__":
    unittest.main()
