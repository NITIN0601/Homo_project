import unittest
from unittest.mock import patch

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


if __name__ == "__main__":
    unittest.main()
