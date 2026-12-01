#!/usr/bin/env python3
"""
Annual Public Holidays & Festivals Sync Script
==============================================
Fetches public holidays from Google's public iCal servers and persists
feed-specific JSON files under backend/data/. Run on demand or schedule externally.

Usage:
    python scripts/sync_google_holidays.py --all-hospitals --year 2026
    python scripts/sync_google_holidays.py --year 2027 --country usa --language en
"""

import argparse
import json
import os
import re
import sys
import tempfile
from datetime import datetime
from pathlib import Path

_project_root = str(Path(__file__).resolve().parents[1])
if _project_root not in sys.path:
    sys.path.insert(0, _project_root)

from backend.holiday_utils import (  # noqa: E402
    build_google_holidays_feed,
    build_holiday_cache_filename,
    build_holiday_entry,
    clean_ics_text,
    resolve_hospital_holiday_calendar,
)

# Try standard libraries
try:
    import requests
    HAS_REQUESTS = True
except ImportError:
    HAS_REQUESTS = False
    import urllib.request

try:
    from ics import Calendar
    HAS_ICS = True
except ImportError:
    HAS_ICS = False


def fetch_google_holidays(
    country_id: str,
    language_code: str,
    year: int,
) -> list[dict]:
    """
    Fetches public holidays directly from Google's public iCal servers without API keys.
    """
    calendar_id, ical_url = build_google_holidays_feed(country_id, language_code)

    print(f"Connecting to Google Calendar public servers for '{country_id.upper()}' ({year})...")
    print(f"Calendar ID: {calendar_id}")
    print(f"URL: {ical_url}")

    ics_text = ""
    if HAS_REQUESTS:
        try:
            resp = requests.get(ical_url, timeout=10, headers={"User-Agent": "AgastyaClinic-SyncScript/1.0"})
            if resp.status_code != 200:
                print(f"Error: Google returned status code {resp.status_code}")
                return []
            ics_text = resp.text
        except Exception as e:
            print(f"Network error occurred via requests: {e}")
            return []
    else:
        try:
            req = urllib.request.Request(ical_url, headers={"User-Agent": "AgastyaClinic-SyncScript/1.0"})
            with urllib.request.urlopen(req, timeout=10) as resp:
                ics_text = resp.read().decode("utf-8", errors="ignore")
        except Exception as e:
            print(f"Network error occurred via urllib: {e}")
            return []

    holidays_found = []

    # If ics package is available, use it; otherwise use our fast RFC 5545 parser
    if HAS_ICS:
        try:
            cal = Calendar(ics_text)
            for event in cal.events:
                event_date = event.begin.date()
                if event_date.year == year:
                    name = event.name or "Holiday"
                    holidays_found.append(
                        build_holiday_entry(
                            event_date.year,
                            event_date.month,
                            event_date.day,
                            name,
                            event.description or "Public Holiday",
                            calendar_id,
                            country_id,
                            language_code,
                        )
                    )
        except Exception as e:
            print(f"Warning: ics library failed to parse ({e}), falling back to regex parser...")
            holidays_found = []

    if not holidays_found:
        vevents = re.findall(r"BEGIN:VEVENT.*?END:VEVENT", ics_text, re.DOTALL)
        for event_str in vevents:
            dtstart_match = re.search(r"DTSTART(?:;VALUE=DATE)?:(\d{8})", event_str)
            summary_match = re.search(r"SUMMARY:(.+?)(?:\r?\n[^\t ]|\r?\n\r?\n|$)", event_str, re.DOTALL)
            desc_match = re.search(r"DESCRIPTION:(.+?)(?:\r?\n[^\t ]|\r?\n\r?\n|$)", event_str, re.DOTALL)

            if not dtstart_match or not summary_match:
                continue

            raw_date = dtstart_match.group(1)
            event_year = int(raw_date[:4])
            if event_year != year:
                continue

            event_month = int(raw_date[4:6])
            event_day = int(raw_date[6:8])

            name = clean_ics_text(summary_match.group(1))
            desc = clean_ics_text(desc_match.group(1)) if desc_match else "Public holiday"
            holidays_found.append(
                build_holiday_entry(
                    event_year,
                    event_month,
                    event_day,
                    name,
                    desc,
                    calendar_id,
                    country_id,
                    language_code,
                )
            )

    # Deduplicate by (date, name) and sort chronologically
    seen = set()
    deduped = []
    for h in sorted(holidays_found, key=lambda x: (x["date"], x["name"])):
        key = (h["date"], h["name"])
        if key not in seen:
            seen.add(key)
            deduped.append(h)

    return deduped


def main():
    parser = argparse.ArgumentParser(description="Sync configured public holidays from Google Calendar.")
    parser.add_argument("--year", type=int, default=datetime.now().year, help="Year to sync (default: current year)")
    parser.add_argument(
        "--country",
        type=str,
        default=None,
        help="Google holiday calendar country ID",
    )
    parser.add_argument(
        "--language",
        type=str,
        default="en",
        help="Google holiday calendar language code",
    )
    parser.add_argument("--output-dir", type=str, default="backend/data", help="Output directory for JSON file")
    parser.add_argument("--all-hospitals", action="store_true", help="Sync each distinct active hospital feed")
    parser.add_argument("--hospitals-file", type=Path, default=Path("backend/data/hospitals.json"))
    args = parser.parse_args()

    if not args.all_hospitals and not args.country:
        parser.error("Choose --all-hospitals or specify --country.")
    feeds = {(args.country, args.language)} if args.country else set()
    skipped = False
    if args.all_hospitals:
        try:
            with args.hospitals_file.open(encoding="utf-8") as file:
                hospitals = json.load(file)
            if not isinstance(hospitals, list):
                raise ValueError("Hospital data must be a list.")
            feeds = set()
            for hospital in hospitals:
                if not isinstance(hospital, dict):
                    raise ValueError("Invalid hospital record.")
                if not hospital.get("isActive", True):
                    continue
                calendar = resolve_hospital_holiday_calendar(hospital)
                if calendar:
                    feeds.add((calendar["countryId"], calendar["languageCode"]))
                else:
                    print(f"Warning: hospital {hospital.get('id', '<unknown>')} has no holiday calendar.")
                    skipped = True
        except (OSError, ValueError, json.JSONDecodeError) as exc:
            print(f"Unable to load hospital calendars: {exc}", file=sys.stderr)
            sys.exit(1)
        if not feeds:
            print("No configured active hospital holiday feeds.", file=sys.stderr)
            sys.exit(1)

    failed = skipped
    out_dir = Path(args.output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    for country, language in sorted(feeds):
        holidays = fetch_google_holidays(country_id=country, language_code=language, year=args.year)
        if not holidays:
            print(f"Warning: No holidays retrieved for {country}/{language} in {args.year}.")
            failed = True
            continue
        out_file = out_dir / build_holiday_cache_filename(args.year, country, language)
        temp_name = None
        try:
            with tempfile.NamedTemporaryFile("w", dir=out_dir, delete=False, encoding="utf-8") as file:
                temp_name = file.name
                json.dump(holidays, file, indent=2, ensure_ascii=False)
            os.replace(temp_name, out_file)
        finally:
            if temp_name and os.path.exists(temp_name):
                os.unlink(temp_name)
        print(f"Synced {len(holidays)} holidays to {out_file.resolve()}.")
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()

