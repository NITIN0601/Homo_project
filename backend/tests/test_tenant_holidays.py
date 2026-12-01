import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from holiday_utils import resolve_hospital_holiday_calendar
from pydantic import ValidationError
from routes.hospital import unified_onboard_endpoint, update_hospital_details_endpoint
from routes.scheduling import list_holidays_endpoint, router, sync_holidays_endpoint
from schemas.hospital import HospitalOnboardRequest
from services import calendar_service
from services.hospital_service import create_hospital
from services.onboarding_service import onboard
from starlette.requests import Request

from scripts import sync_google_holidays

CALENDAR = {"countryId": "usa", "languageCode": "en"}


class TestTenantHolidayOnboarding(unittest.IsolatedAsyncioTestCase):
    async def test_onboarding_passes_selection_to_persistence(self):
        with patch("services.onboarding_service.create_hospital", side_effect=lambda record: record) as save, \
             patch("services.onboarding_service.record_audit_entry"):
            await onboard("hospital", {"id": "test", "name": "Test", "holidayCalendar": CALENDAR}, "admin")
        self.assertEqual(save.call_args.args[0]["holidayCalendar"], CALENDAR)

    def test_creation_persists_override_or_uses_address_by_default(self):
        with patch("services.hospital_service.get_all_hospitals", return_value=[]), \
             patch("services.hospital_service.save_hospital", side_effect=lambda record: record):
            saved = create_hospital({"id": "test", "name": "Test", "holidayCalendar": CALENDAR})
            self.assertEqual(saved["holidayCalendar"], CALENDAR)
            automatic = create_hospital({"id": "other", "name": "Other", "country": "United States"})
            self.assertEqual(automatic["holidayCalendar"], {"countryId": None, "languageCode": "en"})
            self.assertEqual(resolve_hospital_holiday_calendar(automatic)["countryId"], "usa")
        with self.assertRaises(ValidationError):
            HospitalOnboardRequest.model_validate({
                "id": "test", "name": "Test", "doctor_name": "Doctor",
                "doctor_email": "doctor@example.com",
                "holidayCalendar": {"countryId": "../bad", "languageCode": "en"},
            })
        request = HospitalOnboardRequest.model_validate({
            "id": "test", "name": "Test", "doctor_name": "Doctor",
            "doctor_email": "doctor@example.com", "country": "United States",
        })
        self.assertEqual(request.model_dump()["holidayCalendar"], {"countryId": None, "languageCode": "en"})


class TestHolidayEndpoints(unittest.IsolatedAsyncioTestCase):
    def test_sync_endpoint_requires_authentication(self):
        app = FastAPI()
        app.include_router(router)
        with TestClient(app) as client:
            response = client.post("/calendar/holidays/sync?year=2026", headers={"X-Tenant-ID": "usa"})
        self.assertIn(response.status_code, (401, 403))

    async def test_request_uses_selected_hospital_and_rejects_unknown(self):
        hospitals = [
            {"id": "india", "contact": {"address": {"country": "India"}}},
            {"id": "usa", "contact": {"address": {"country": "United States"}}},
            {"id": "unknown", "contact": {"address": {"country": "United Arab Emirates"}}},
        ]
        def request(tenant):
            return Request({"type": "http", "method": "GET", "path": "/", "headers": [(b"x-tenant-id", tenant.encode())]})
        with patch("services.hospital_service.get_all_hospitals", return_value=hospitals), \
             patch("routes.scheduling.fetch_google_calendar_holidays", return_value=[]) as fetch:
            response = await list_holidays_endpoint(request("usa"), year=2026, month=None)
            self.assertEqual(response["calendar_id"], "en.usa#holiday@group.v.calendar.google.com")
            fetch.assert_awaited_once_with(2026, "usa", "en")
            with self.assertRaises(HTTPException) as unknown:
                await list_holidays_endpoint(request("unknown"), year=2026, month=None)
            self.assertEqual(unknown.exception.status_code, 409)
            with self.assertRaises(HTTPException) as missing:
                await list_holidays_endpoint(request("missing"), year=2026, month=None)
            self.assertEqual(missing.exception.status_code, 404)

    async def test_sync_cannot_target_another_hospital(self):
        request = Request({"type": "http", "method": "POST", "path": "/", "headers": [(b"x-tenant-id", b"usa")]})
        with patch("services.hospital_service.get_all_hospitals", return_value=[
            {"id": "usa", "contact": {"address": {"country": "United States"}}},
        ]):
            with self.assertRaises(HTTPException) as error:
                await sync_holidays_endpoint(request, year=2026, user={"role": "admin", "hospital_id": "india"})
        self.assertEqual(error.exception.status_code, 403)

    async def test_raw_onboarding_and_updates_validate_calendar(self):
        with patch("routes.hospital.onboard", return_value={"status": "created"}) as onboard_call:
            await unified_onboard_endpoint(
                {"id": "new", "name": "New", "country": "United States"},
                target="hospital", user={"role": "super_admin"},
            )
        self.assertEqual(onboard_call.call_args.args[1]["holidayCalendar"], {"countryId": None, "languageCode": "en"})
        with self.assertRaises(HTTPException) as missing:
            await unified_onboard_endpoint(
                {"id": "new", "name": "New", "holidayCalendar": {"countryId": "../bad"}},
                target="hospital", user={"role": "super_admin"}
            )
        self.assertEqual(missing.exception.status_code, 422)
        with patch("routes.hospital._exact_hospital", return_value={"id": "usa"}), \
             patch("routes.hospital.save_hospital") as save:
            with self.assertRaises(HTTPException) as invalid:
                await update_hospital_details_endpoint(
                    "usa", {"holidayCalendar": {"countryId": "../bad", "languageCode": "en"}}, {"role": "super_admin"}
                )
            self.assertEqual(invalid.exception.status_code, 422)
            save.assert_not_called()

    async def test_address_change_updates_automatic_calendar_and_preserves_override(self):
        hospital = {
            "id": "clinic", "contact": {"address": {"country": "India"}},
            "holidayCalendar": {"countryId": None, "languageCode": "en"},
        }
        with patch("routes.hospital._exact_hospital", return_value=hospital), \
             patch("routes.hospital.save_hospital"), patch("routes.hospital.list_doctors", return_value=[]):
            await update_hospital_details_endpoint(
                "clinic", {"contact": {"address": {"country": "United States"}}}, {"role": "super_admin"}
            )
        self.assertEqual(resolve_hospital_holiday_calendar(hospital)["countryId"], "usa")
        hospital["holidayCalendar"]["countryId"] = "indian"
        self.assertEqual(resolve_hospital_holiday_calendar(hospital)["countryId"], "indian")


class TestHolidayFeedCache(unittest.IsolatedAsyncioTestCase):
    async def test_expired_disk_cache_is_refetched_and_external_changes_are_visible(self):
        content = "BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART;VALUE=DATE:20260704\nSUMMARY:Fresh\nEND:VEVENT\nEND:VCALENDAR"
        client_class = httpx.AsyncClient
        with tempfile.TemporaryDirectory() as directory, \
             patch.object(calendar_service, "DATA_DIR", Path(directory)), \
             patch.object(calendar_service.httpx, "AsyncClient",
                          side_effect=lambda **kwargs: client_class(
                              transport=httpx.MockTransport(lambda request: httpx.Response(200, text=content)), **kwargs
                          )):
            path = calendar_service.get_holiday_file_path(2026, "usa", "en")
            path.write_text(json.dumps([{"name": "Old", "calendar_id": "en.usa#holiday@group.v.calendar.google.com"}]))
            old = time.time() - calendar_service.CACHE_TTL_SECONDS - 1
            os.utime(path, (old, old))
            fresh = await calendar_service.fetch_google_calendar_holidays(2026, "usa", "en")
            self.assertEqual(fresh[0]["name"], "Fresh")
            path.write_text(json.dumps([{"name": "Other worker", "calendar_id": "en.usa#holiday@group.v.calendar.google.com"}]))
            updated = await calendar_service.fetch_google_calendar_holidays(2026, "usa", "en")
            self.assertEqual(updated[0]["name"], "Other worker")

    async def test_two_feeds_and_failed_refresh_are_isolated(self):
        content = "BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART;VALUE=DATE:20260704\nSUMMARY:Holiday\nEND:VEVENT\nEND:VCALENDAR"
        def respond(request):
            if "indian" in str(request.url):
                return httpx.Response(200, text=content.replace("Holiday", "India Day"))
            return httpx.Response(200, text=content.replace("Holiday", "US Day"))
        client_class = httpx.AsyncClient
        with tempfile.TemporaryDirectory() as directory, \
             patch.object(calendar_service, "DATA_DIR", Path(directory)), \
             patch.object(calendar_service.httpx, "AsyncClient",
                          side_effect=lambda **kwargs: client_class(transport=httpx.MockTransport(respond), **kwargs)):
            india = await calendar_service.fetch_google_calendar_holidays(2026, "indian", "en")
            usa = await calendar_service.fetch_google_calendar_holidays(2026, "usa", "en")
            self.assertEqual((india[0]["name"], usa[0]["name"]), ("India Day", "US Day"))
            self.assertTrue((Path(directory) / "holidays_indian_en_2026.json").exists())
            self.assertTrue((Path(directory) / "holidays_usa_en_2026.json").exists())
            with patch.object(calendar_service.httpx, "AsyncClient", side_effect=OSError("offline")):
                with self.assertRaisesRegex(RuntimeError, "Unable to refresh"):
                    await calendar_service.fetch_google_calendar_holidays(2026, "usa", "en", force_refresh=True)


class TestAnnualHolidaySync(unittest.TestCase):
    def test_all_hospitals_syncs_each_distinct_feed_and_reports_unknown(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "hospitals.json"
            source.write_text(json.dumps([
                {"id": "a", "country": "India"},
                {"id": "b", "country": "United States"},
                {"id": "c", "country": "United States"},
                {"id": "d", "country": "United Arab Emirates"},
            ]), encoding="utf-8")
            args = ["sync", "--all-hospitals", "--year", "2026", "--hospitals-file", str(source), "--output-dir", directory]
            with patch.object(sys, "argv", args), \
                 patch.object(sync_google_holidays, "fetch_google_holidays", return_value=[{"date": "2026-01-01"}]) as fetch:
                with self.assertRaises(SystemExit) as result:
                    sync_google_holidays.main()
            self.assertEqual(result.exception.code, 1)
            self.assertEqual(fetch.call_count, 2)
            self.assertTrue((Path(directory) / "holidays_indian_en_2026.json").exists())
            self.assertTrue((Path(directory) / "holidays_usa_en_2026.json").exists())
