import unittest
from services.supabase_service import _appointment_payload, format_supabase_appointment


class TestAppointmentMapping(unittest.TestCase):
    def record(self):
        return {
            "id": "apt-synthetic", "hospitalId": "clinic-a", "doctorId": "doctor-b",
            "doctorName": "Synthetic Physician", "patientId": "patient-a",
            "patientName": "Synthetic Patient", "patientEmail": "patient@example.test",
            "patientPhone": "+15550100", "hospitalDate": "2099-11-25", "hospitalSlot": "10:00",
            "date": "2099-11-24", "time": "11:30 PM",
            "start_time": "2099-11-25T10:00:00+05:30", "end_time": "2099-11-25T10:30:00+05:30",
            "status": "In Consultation",
        }

    def test_database_round_trip_preserves_doctor_partner_identity_and_local_dates(self):
        record = self.record()
        payload = _appointment_payload(record)
        self.assertEqual(payload["start_time"], record["start_time"])
        self.assertEqual(payload["end_time"], record["end_time"])
        self.assertEqual(format_supabase_appointment(payload), record)
        changed = {**record, "doctorId": "doctor-c", "status": "Confirmed"}
        self.assertEqual(_appointment_payload(changed)["id"], payload["id"])

    def test_pending_reservations_do_not_acquire_a_default_physician(self):
        record = {**self.record(), "doctorId": None, "doctorName": None, "status": "Pending"}
        payload = _appointment_payload(record)
        self.assertIsNone(payload["doctor_id"])
        self.assertIsNone(payload["doctor_title"])
        self.assertEqual(format_supabase_appointment(payload), record)

    def test_policy_acceptance_survives_appointment_database_mapping(self):
        evidence = {
            "hospital_id": "clinic-a", "accepted_by": "patient-a", "version": "version-a",
            "terms": "Original terms", "privacy": "Original privacy",
            "terms_accepted": True, "privacy_accepted": True, "accepted_at": "2099-01-01T00:00:00+00:00",
        }
        record = {**self.record(), "policyAcceptance": evidence}
        self.assertEqual(format_supabase_appointment(_appointment_payload(record))["policyAcceptance"], evidence)
