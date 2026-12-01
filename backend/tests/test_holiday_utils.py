import unittest

from holiday_utils import (
    build_holiday_cache_filename,
    build_google_holidays_feed,
    build_holiday_entry,
    clean_ics_text,
    map_emoji_for_holiday,
    resolve_hospital_holiday_calendar,
)


class TestHolidayUtils(unittest.TestCase):
    def test_builds_public_holiday_feed_urls(self):
        self.assertEqual(
            build_google_holidays_feed("usa", "en"),
            (
                "en.usa#holiday@group.v.calendar.google.com",
                "https://calendar.google.com/calendar/ical/en.usa%23holiday%40group.v.calendar.google.com/public/basic.ics",
            ),
        )
        self.assertEqual(
            build_google_holidays_feed("INdian", "EN"),
            (
                "en.indian#holiday@group.v.calendar.google.com",
                "https://calendar.google.com/calendar/ical/en.indian%23holiday%40group.v.calendar.google.com/public/basic.ics",
            ),
        )
        with self.assertRaises(ValueError):
            build_google_holidays_feed("../us", "en")

    def test_scopes_holiday_cache_files_by_region_and_language(self):
        self.assertEqual(build_holiday_cache_filename(2026, "usa", "en"), "holidays_usa_en_2026.json")

    def test_existing_hospitals_only_infer_verified_countries(self):
        self.assertEqual(
            resolve_hospital_holiday_calendar({"contact": {"address": {"country": "United States"}}}),
            {"countryId": "usa", "languageCode": "en"},
        )
        self.assertIsNone(resolve_hospital_holiday_calendar({"contact": {"address": {"country": "United Arab Emirates"}}}))
        self.assertEqual(
            resolve_hospital_holiday_calendar({"country": "India", "holidayCalendar": {"countryId": "usa", "languageCode": "en"}}),
            {"countryId": "usa", "languageCode": "en"},
        )
        self.assertEqual(
            resolve_hospital_holiday_calendar({"country": "India", "holidayCalendar": {"countryId": None, "languageCode": "hi"}}),
            {"countryId": "indian", "languageCode": "hi"},
        )
        self.assertEqual(
            resolve_hospital_holiday_calendar({"country": "US", "holidayCalendar": {"countryId": None, "languageCode": "en"}}),
            {"countryId": "usa", "languageCode": "en"},
        )

    def test_cleans_folded_and_escaped_ics_text(self):
        self.assertEqual(
            clean_ics_text("Diwali\\, Festival\\; Day\\nContinued\r\n Name"),
            "Diwali, Festival; Day ContinuedName",
        )

    def test_maps_known_and_unknown_holiday_emojis(self):
        self.assertEqual(map_emoji_for_holiday("Diwali celebration"), "🪔")
        self.assertEqual(map_emoji_for_holiday("Unknown observance"), "✨")

    def test_builds_standard_holiday_entries(self):
        national = build_holiday_entry(2026, 1, 26, "Republic Day", "Public holiday", "test-calendar")
        self.assertEqual(national["date"], "2026-01-26")
        self.assertEqual(national["type"], "national")
        self.assertEqual(national["emoji"], "🇮🇳")
        self.assertEqual(national["calendar_id"], "test-calendar")

        state = build_holiday_entry(2026, 11, 1, "Karnataka Rajyotsava", "Public holiday", "test-calendar")
        self.assertEqual(state["type"], "state")

        festival = build_holiday_entry(2026, 11, 8, "Diwali", "Festival", "test-calendar")
        self.assertEqual(festival["type"], "festival")

    def test_uses_generic_metadata_for_non_indian_holidays(self):
        holiday = build_holiday_entry(
            2026,
            7,
            4,
            "Independence Day",
            "Public holiday",
            "test-calendar",
            country_id="usa",
        )
        self.assertEqual(holiday["type"], "public")
        self.assertEqual(holiday["emoji"], "🎉")

    def test_uses_generic_metadata_for_non_english_feeds(self):
        holiday = build_holiday_entry(
            2026,
            1,
            26,
            "गणतंत्र दिवस",
            "Public holiday",
            "test-calendar",
            country_id="indian",
            language_code="hi",
        )
        self.assertEqual(holiday["type"], "public")
        self.assertEqual(holiday["emoji"], "🎉")


if __name__ == "__main__":
    unittest.main()
