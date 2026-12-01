import unittest
from unittest.mock import patch

from fastapi import HTTPException
from pydantic import ValidationError
from routes.hospital import update_hospital_details_endpoint
from schemas.hospital import HospitalOnboardRequest
from services.hospital_service import create_hospital, get_hospital_by_domain
from services.onboarding_service import onboard


class TestGoogleReviewOnboarding(unittest.TestCase):
    def test_onboarding_accepts_and_persists_the_tenant_review_location(self):
        request = HospitalOnboardRequest.model_validate(
            {
                "id": "clinic-a",
                "name": "Clinic A",
                "domain": "Clinic-A.example.com.",
                "holidayCalendar": {"countryId": "indian", "languageCode": "en"},
                "google_review_url": "https://g.page/r/clinic-a/review",
                "google_place_id": "place-clinic-a",
                "doctor_name": "Dr. Clinic A",
                "doctor_email": "doctor@clinic-a.example",
            }
        )
        with patch("services.hospital_service.get_all_hospitals", return_value=[]), patch(
            "services.hospital_service.save_hospital", side_effect=lambda record: record
        ):
            saved = create_hospital(request.model_dump())

        self.assertEqual(saved["contact"]["googleReviewUrl"], "https://g.page/r/clinic-a/review")
        self.assertEqual(saved["contact"]["googlePlaceId"], "place-clinic-a")
        self.assertEqual(saved["domain"], "clinic-a.example.com")
        self.assertEqual(saved["subdomains"], ["clinic-a"])

    def test_onboarding_rejects_non_google_or_non_https_review_urls(self):
        with self.assertRaises(ValidationError):
            HospitalOnboardRequest.model_validate(
                {
                    "id": "clinic-a",
                    "name": "Clinic A",
                    "google_review_url": "http://example.test/review",
                    "holidayCalendar": {"countryId": "indian", "languageCode": "en"},
                    "doctor_name": "Dr. Clinic A",
                    "doctor_email": "doctor@clinic-a.example",
                }
            )

    def test_onboarding_rejects_domain_urls_instead_of_hostnames(self):
        with self.assertRaises(ValidationError):
            HospitalOnboardRequest.model_validate(
                {
                    "id": "clinic-a",
                    "name": "Clinic A",
                    "domain": "https://clinic-a.example.com/path",
                    "holidayCalendar": {"countryId": "indian", "languageCode": "en"},
                    "doctor_name": "Dr. Clinic A",
                    "doctor_email": "doctor@clinic-a.example",
                }
            )


class TestTenantDomainOnboarding(unittest.IsolatedAsyncioTestCase):
    async def test_onboarding_passes_the_custom_domain_to_hospital_persistence(self):
        with patch(
            "services.onboarding_service.create_hospital",
            side_effect=lambda record: record,
        ) as persist_hospital, patch("services.onboarding_service.record_audit_entry"):
            result = await onboard(
                "hospital",
                {
                    "id": "clinic-a",
                    "name": "Clinic A",
                    "domain": "clinic-a.example.com",
                    "holidayCalendar": {"countryId": "indian", "languageCode": "en"},
                },
                actor_email="admin@example.com",
            )

        self.assertEqual(persist_hospital.call_args.args[0]["domain"], "clinic-a.example.com")
        self.assertEqual(result["hospital"]["domain"], "clinic-a.example.com")

    async def test_custom_domain_cannot_be_assigned_to_two_active_tenants(self):
        with patch(
            "services.hospital_service.get_all_hospitals",
            return_value=[
                {
                    "id": "existing",
                    "slug": "existing",
                    "domain": "clinic-a.example.com",
                    "subdomains": ["existing"],
                }
            ],
        ):
            with self.assertRaisesRegex(ValueError, "already assigned"):
                create_hospital(
                    {
                        "id": "clinic-a",
                        "name": "Clinic A",
                        "domain": "clinic-a.example.com",
                        "holidayCalendar": {"countryId": "indian", "languageCode": "en"},
                    }
                )

    async def test_inactive_tenant_does_not_block_host_reuse(self):
        with patch(
            "services.hospital_service.get_all_hospitals",
            return_value=[
                {
                    "id": "inactive",
                    "domain": "clinic-a.example.com",
                    "subdomains": ["clinic-a"],
                    "isActive": False,
                }
            ],
        ), patch("services.hospital_service.save_hospital", side_effect=lambda record: record):
            saved = create_hospital(
                {
                    "id": "clinic-a",
                    "name": "Clinic A",
                    "domain": "clinic-a.example.com",
                    "holidayCalendar": {"countryId": "indian", "languageCode": "en"},
                }
            )

        self.assertEqual(saved["domain"], "clinic-a.example.com")

    async def test_hospital_update_rejects_another_tenants_domain(self):
        hospital = {"id": "clinic-a", "domain": "clinic-a.example.com"}
        other_hospital = {"id": "clinic-b", "domain": "clinic-b.example.com"}
        with patch("routes.hospital._exact_hospital", return_value=hospital), patch(
            "routes.hospital.get_all_hospitals",
            return_value=[hospital, other_hospital],
        ):
            with self.assertRaises(HTTPException) as raised:
                await update_hospital_details_endpoint(
                    "clinic-a",
                    {"domain": "clinic-b.example.com"},
                    {"role": "super_admin"},
                )

        self.assertEqual(raised.exception.status_code, 422)

    async def test_exact_domain_precedes_legacy_subdomain_alias(self):
        exact_hospital = {
            "id": "clinic-a",
            "domain": "clinic-a.example.com",
            "subdomains": ["clinic-a"],
        }
        with patch(
            "services.hospital_service.get_all_hospitals",
            return_value=[
                {"id": "legacy", "subdomains": ["clinic"]},
                exact_hospital,
            ],
        ):
            self.assertIs(get_hospital_by_domain("clinic-a.example.com"), exact_hospital)

    async def test_www_resolves_configured_domain_but_respects_exact_match(self):
        clinic = {"id": "clinic-a", "domain": "clinic-a.example.com"}
        www_clinic = {"id": "clinic-b", "domain": "www.clinic-a.example.com"}
        with patch("services.hospital_service.get_all_hospitals", return_value=[clinic]):
            self.assertIs(get_hospital_by_domain("WWW.CLINIC-A.EXAMPLE.COM."), clinic)
            self.assertIsNone(get_hospital_by_domain("www.clinic-a.example.com.attacker.test"))
        with patch("services.hospital_service.get_all_hospitals", return_value=[clinic, www_clinic]):
            self.assertIs(get_hospital_by_domain("www.clinic-a.example.com"), www_clinic)

    async def test_slug_subdomain_does_not_match_a_shorter_legacy_alias(self):
        clinic = {
            "id": "clinic-a",
            "domain": None,
            "subdomains": ["clinic-a"],
        }
        with patch(
            "services.hospital_service.get_all_hospitals",
            return_value=[
                {"id": "legacy", "subdomains": ["clinic"]},
                clinic,
            ],
        ):
            self.assertIs(get_hospital_by_domain("clinic-a.platform.example"), clinic)


if __name__ == "__main__":
    unittest.main()
