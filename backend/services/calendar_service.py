"""Fetch and cache the configured Google public-holiday calendar."""

import asyncio
import json
import logging
import re
import time
from pathlib import Path
from typing import Any

from holiday_utils import (
    build_google_holidays_feed,
    build_holiday_cache_filename,
    build_holiday_entry,
    clean_ics_text,
)
from services.data_store import save_json

try:
    import httpx

    HAS_HTTPX = True
    NETWORK_ERRORS = (OSError, httpx.HTTPError)
except ImportError:
    HAS_HTTPX = False
    import urllib.request
    NETWORK_ERRORS = (OSError,)

logger = logging.getLogger("calendar_service")

# Persistent storage directory
DATA_DIR = Path(__file__).resolve().parent.parent / "data"

CACHE_TTL_SECONDS = 86400  # 24 hours


def get_holiday_file_path(year: int, country_id: str, language_code: str) -> Path:
    """Return the cache file path for the configured holiday calendar and year."""
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    filename = build_holiday_cache_filename(
        year,
        country_id,
        language_code,
    )
    return DATA_DIR / filename


def load_holidays_from_disk(year: int, country_id: str, language_code: str) -> list[dict[str, Any]] | None:
    """Load cached holidays for a year and configured calendar from local JSON storage."""
    file_paths = [get_holiday_file_path(year, country_id, language_code)]
    calendar_id, _ = build_google_holidays_feed(country_id, language_code)
    if country_id == "indian" and language_code == "en":
        file_paths.append(DATA_DIR / f"holidays_{year}.json")

    for file_path in file_paths:
        try:
            if not file_path.is_file() or time.time() - file_path.stat().st_mtime >= CACHE_TTL_SECONDS:
                continue
            with open(file_path, encoding="utf-8") as f:
                data = json.load(f)
                if (
                    isinstance(data, list)
                    and data
                    and all(isinstance(item, dict) and item.get("calendar_id") == calendar_id for item in data)
                ):
                    logger.debug("Loaded %d holidays from disk: %s", len(data), file_path)
                    return data
        except (OSError, json.JSONDecodeError) as err:
            logger.warning("Failed to read holidays from %s: %s", file_path, err)
    return None


def save_holidays_to_disk(year: int, country_id: str, language_code: str, holidays: list[dict[str, Any]]) -> None:
    """Persist structured holidays for a year to local disk storage."""
    file_path = get_holiday_file_path(year, country_id, language_code)
    save_json(file_path, holidays)
    logger.info("Successfully persisted %d holidays to disk: %s", len(holidays), file_path)


async def fetch_google_calendar_holidays(
    year: int, country_id: str, language_code: str, force_refresh: bool = False
) -> list[dict[str, Any]]:
    """
    Fetch and parse the configured public-holiday feed for a specific year.
    1. Reads from local persistent disk storage if present.
    2. If missing or force_refresh is requested (e.g. 1st Jan yearly sync),
       fetches live from Google Calendar public iCal feed, parses, and saves to disk.
    """
    country_id = country_id.strip().lower()
    language_code = language_code.strip().lower()
    calendar_id, feed_url = build_google_holidays_feed(country_id, language_code)
    if not force_refresh:
        disk_holidays = await asyncio.to_thread(load_holidays_from_disk, year, country_id, language_code)
        if disk_holidays:
            return disk_holidays

    logger.info(
        "Fetching configured Google public-holiday feed for year %d (force_refresh=%s)",
        year,
        force_refresh,
    )

    ics_content = ""
    try:
        if HAS_HTTPX:
            async with httpx.AsyncClient(timeout=10.0, follow_redirects=True) as client:
                resp = await client.get(
                    feed_url,
                    headers={"User-Agent": "EHR-AppointmentEngine/1.0"},
                )
                resp.raise_for_status()
                ics_content = resp.text
        else:
            def fetch_with_urllib() -> str:
                req = urllib.request.Request(
                    feed_url,
                    headers={"User-Agent": "EHR-AppointmentEngine/1.0"},
                )
                with urllib.request.urlopen(req, timeout=10.0) as resp:
                    return resp.read().decode("utf-8", errors="ignore")

            ics_content = await asyncio.to_thread(fetch_with_urllib)
    except NETWORK_ERRORS as exc:
        logger.warning("Failed to fetch live ICS from Google Calendar: %s", exc)
        if force_refresh:
            raise RuntimeError("Unable to refresh the public holiday feed.") from exc
        raise RuntimeError("The public holiday feed is unavailable and no fresh cached data exists.") from exc

    # Parse VEVENT blocks
    vevents = re.findall(r"BEGIN:VEVENT.*?END:VEVENT", ics_content, re.DOTALL)
    holidays_by_year: dict[int, list[dict[str, Any]]] = {}

    for event_str in vevents:
        dtstart_match = re.search(r"DTSTART(?:;VALUE=DATE)?:(\d{8})", event_str)
        summary_match = re.search(r"SUMMARY:(.+?)(?:\r?\n[^\t ]|\r?\n\r?\n|$)", event_str, re.DOTALL)
        desc_match = re.search(r"DESCRIPTION:(.+?)(?:\r?\n[^\t ]|\r?\n\r?\n|$)", event_str, re.DOTALL)

        if not dtstart_match or not summary_match:
            continue

        raw_date = dtstart_match.group(1)
        event_year = int(raw_date[:4])
        event_month = int(raw_date[4:6])
        event_day = int(raw_date[6:8])

        name = clean_ics_text(summary_match.group(1))
        desc = clean_ics_text(desc_match.group(1)) if desc_match else "Public holiday"
        entry = build_holiday_entry(
            event_year,
            event_month,
            event_day,
            name,
            desc,
            calendar_id,
            country_id,
            language_code,
        )

        holidays_by_year.setdefault(event_year, []).append(entry)

    if year not in holidays_by_year:
        raise RuntimeError(f"No public holidays were found in the feed for {year}.")

    # Sort each year's events chronologically, eliminate duplicates, and save to disk
    requested_holidays: list[dict[str, Any]] = []
    for yr, hols in holidays_by_year.items():
        seen = set()
        deduped = []
        for h in sorted(hols, key=lambda x: (x["date"], x["name"])):
            key = (h["date"], h["name"])
            if key not in seen:
                seen.add(key)
                deduped.append(h)
        await asyncio.to_thread(save_holidays_to_disk, yr, country_id, language_code, deduped)
        if yr == year:
            requested_holidays = deduped

    return requested_holidays


def filter_holidays_by_month(holidays: list[dict[str, Any]], month_1_indexed: int) -> list[dict[str, Any]]:
    """Filter holidays for a specific month (1=Jan .. 12=Dec)."""
    return [h for h in holidays if h.get("month") == month_1_indexed]
