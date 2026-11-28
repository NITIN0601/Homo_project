import unittest
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from core.security import create_access_token
from main import app


class TestTenantScopedFeedbackRoutes(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        self.patient_headers = self._headers(
            {
                "sub": "patient-a",
                "id": "patient-a",
                "name": "Patient A",
                "role": "patient",
                "hospital_id": "clinic-a",
            }
        )
        self.admin_headers = self._headers(
            {"sub": "admin-a", "name": "Clinic Admin", "role": "admin", "hospital_id": "clinic-a"}
        )

    @staticmethod
    def _headers(claims):
        return {"Authorization": f"Bearer {create_access_token(claims)}"}

    def test_patient_feedback_is_assigned_from_verified_claims(self):
        with patch(
            "routes.feedback._active_hospital",
            return_value={"features": {"enableFollowupFeedback": True}},
        ), patch("routes.feedback.create_feedback", new_callable=AsyncMock) as save_feedback:
            save_feedback.side_effect = lambda record: record
            response = self.client.post(
                "/api/v1/feedback",
                headers=self.patient_headers,
                json={
                    "rating": 4,
                    "topic": "Consultation",
                    "comments": "Private feedback",
                    "recoveryStatus": "Improving",
                },
            )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["patientId"], "patient-a")
        self.assertEqual(save_feedback.await_args.args[0]["hospital_id"], "clinic-a")
        self.assertEqual(save_feedback.await_args.args[0]["status"], "pending")
        self.assertNotIn("hospital_id", response.json())

    def test_patient_cannot_choose_another_tenant_in_the_submission(self):
        response = self.client.post(
            "/api/v1/feedback",
            headers=self.patient_headers,
            json={"rating": 4, "topic": "Consultation", "hospital_id": "clinic-b"},
        )
        self.assertEqual(response.status_code, 422)

    def test_admin_cannot_read_feedback_for_another_tenant(self):
        response = self.client.get(
            "/api/v1/feedback?hospital_id=clinic-b",
            headers=self.admin_headers,
        )
        self.assertEqual(response.status_code, 403)

    def test_assigned_admin_lists_only_their_tenant_feedback(self):
        records = [
            {
                "id": "feedback-a",
                "patient_id": "patient-a",
                "patient_name": "Patient A",
                "rating": 5,
                "status": "pending",
                "topic": "Consultation",
                "comments": "Private",
                "submitted_at": "2026-11-26T17:00:00+00:00",
                "hospital_id": "clinic-a",
            }
        ]
        with patch("routes.feedback._active_hospital", return_value={}), patch(
            "routes.feedback.list_feedback", new_callable=AsyncMock, return_value=records
        ) as fetch_feedback:
            response = self.client.get("/api/v1/feedback", headers=self.admin_headers)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()[0]["id"], "feedback-a")
        fetch_feedback.assert_awaited_once_with("clinic-a")

    def test_storage_errors_are_reported_as_service_unavailable(self):
        from services.feedback_service import FeedbackStorageUnavailable

        with patch(
            "routes.feedback._active_hospital",
            return_value={"features": {"enableFollowupFeedback": True}},
        ), patch(
            "routes.feedback.create_feedback",
            new_callable=AsyncMock,
            side_effect=FeedbackStorageUnavailable("Feedback storage is unavailable."),
        ):
            response = self.client.post(
                "/api/v1/feedback",
                headers=self.patient_headers,
                json={"rating": 4, "topic": "Consultation"},
            )

        self.assertEqual(response.status_code, 503)


if __name__ == "__main__":
    unittest.main()
