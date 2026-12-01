"""Holiday formatting and ICS helpers shared by the API and sync script."""

import re
from typing import Any, TypedDict
from urllib.parse import quote

HOLIDAY_EMOJI_DICT: dict[str, str] = {
    "bhogi": "🔥",
    "lohri": "🔥",
    "makar sankranti": "🪁",
    "pongal": "🪁",
    "sankranti": "🪁",
    "vasant panchami": "🛐",
    "basant panchami": "🛐",
    "republic day": "🇮🇳",
    "independence day": "🇮🇳",
    "gandhi jayanti": "🕊️",
    "ambedkar": "📜",
    "maha shivaratri": "🥛",
    "shivaratri": "🥛",
    "holika dahan": "🔥",
    "chhoti holi": "🔥",
    "holi": "🎨",
    "ugadi": "🌿",
    "gudi padwa": "🌿",
    "rama navami": "👑",
    "ram navami": "👑",
    "buddha purnima": "🪷",
    "jagannath": "🛕",
    "ratha yatra": "🛕",
    "raksha bandhan": "👫",
    "rakhi": "👫",
    "krishna janmashtami": "👑",
    "janmashtami": "👑",
    "ganesh chaturthi": "🐘",
    "vinayaka": "🐘",
    "maha navami": "🔱",
    "durga puja": "🔱",
    "dussehra": "🏹",
    "dasara": "🏹",
    "vijayadashami": "🏹",
    "karwa chauth": "🌕",
    "naraka chaturdashi": "🪔",
    "diwali": "🪔",
    "deepavali": "🪔",
    "govardhan": "👫",
    "bhai dooj": "👫",
    "chhath puja": "☀️",
    "chhath": "☀️",
    "eid al-fitr": "🌙",
    "ramadan": "🌙",
    "eid al-adha": "🐑",
    "bakrid": "🐑",
    "muharram": "🛐",
    "ashura": "🛐",
    "milad un-nabi": "🕌",
    "id-e-milad": "🕌",
    "good friday": "✝️",
    "easter": "🥚",
    "christmas": "🎄",
    "guru nanak": "🪯",
    "rajyotsava": "💛",
}

COUNTRY_HOLIDAY_FEEDS = {
    "india": "indian", "bharat": "indian", "in": "indian",
    "united states": "usa", "united states of america": "usa", "usa": "usa", "us": "usa",
    "united kingdom": "uk", "great britain": "uk", "uk": "uk", "gb": "uk",
    "australia": "australian", "au": "australian",
    "canada": "canadian", "ca": "canadian",
    "germany": "german", "de": "german",
    "france": "french", "fr": "french",
    "singapore": "singapore", "sg": "singapore",
}


class HolidayCalendarConfig(TypedDict):
    countryId: str | None
    languageCode: str


def normalize_holiday_calendar(calendar: Any) -> HolidayCalendarConfig:
    if calendar is None:
        calendar = {}
    if not isinstance(calendar, dict):
        raise ValueError("Invalid holiday calendar configuration.")
    if set(calendar) - {"countryId", "languageCode"}:
        raise ValueError("Unknown holiday calendar configuration field.")
    country_id = calendar.get("countryId")
    language_code = calendar.get("languageCode", "en")
    if country_id is not None and not isinstance(country_id, str):
        raise ValueError("Invalid holiday calendar country ID.")
    if not isinstance(language_code, str):
        raise ValueError("Holiday calendar language is required.")
    country_id = country_id.strip().lower() if country_id is not None else None
    language_code = language_code.strip().lower()
    if country_id == "":
        raise ValueError("Holiday calendar country ID cannot be empty.")
    build_google_holidays_feed(country_id or "indian", language_code)
    return {"countryId": country_id, "languageCode": language_code}


def resolve_hospital_holiday_calendar(hospital: dict[str, Any]) -> dict[str, str] | None:
    """Resolve the override or the verified feed for the facility's address."""
    calendar = normalize_holiday_calendar(hospital.get("holidayCalendar"))
    country_id = calendar["countryId"]
    language_code = calendar["languageCode"]
    if country_id:
        return {"countryId": country_id, "languageCode": language_code}

    contact = hospital.get("contact") or {}
    address = contact.get("address") or {}
    country = address.get("country") or hospital.get("country") or ""
    country_id = COUNTRY_HOLIDAY_FEEDS.get(str(country).strip().lower())
    return {"countryId": country_id, "languageCode": language_code} if country_id else None


def build_google_holidays_feed(
    country_id: str = "indian",
    language_code: str = "en",
) -> tuple[str, str]:
    country_id = country_id.strip().lower()
    language_code = language_code.strip().lower()
    if len(country_id) > 50 or not re.fullmatch(r"[a-z0-9-]+", country_id):
        raise ValueError("Holiday calendar country ID contains unsupported characters.")
    if len(language_code) > 20 or not re.fullmatch(r"[a-z0-9-]+", language_code):
        raise ValueError("Holiday calendar language code contains unsupported characters.")

    calendar_id = f"{language_code}.{country_id}#holiday@group.v.calendar.google.com"
    encoded_calendar_id = quote(calendar_id, safe="")
    feed_url = f"https://calendar.google.com/calendar/ical/{encoded_calendar_id}/public/basic.ics"
    return calendar_id, feed_url


def build_holiday_cache_filename(year: int, country_id: str, language_code: str) -> str:
    build_google_holidays_feed(country_id, language_code)
    return f"holidays_{country_id.strip().lower()}_{language_code.strip().lower()}_{year}.json"


def map_emoji_for_holiday(name: str) -> str:
    """Map a holiday name to its configured emoji."""
    name_lower = name.lower()
    for keyword, emoji in HOLIDAY_EMOJI_DICT.items():
        if keyword in name_lower:
            return emoji
    return "✨"


def clean_ics_text(text: str) -> str:
    """Unescape ICS line folding and escaped punctuation."""
    unfolded = re.sub(r"\r?\n[ \t]", "", text)
    return unfolded.replace(r"\,", ",").replace(r"\;", ";").replace(r"\n", " ").strip()


def build_holiday_entry(
    year: int,
    month: int,
    day: int,
    name: str,
    description: str,
    calendar_id: str,
    country_id: str = "indian",
    language_code: str = "en",
) -> dict[str, Any]:
    name_lower = name.lower()
    if country_id.strip().lower() == "indian" and language_code.strip().lower() == "en":
        if any(keyword in name_lower for keyword in ("republic day", "independence day", "gandhi jayanti")):
            holiday_type = "national"
        elif "rajyotsava" in name_lower:
            holiday_type = "state"
        else:
            holiday_type = "festival"
        emoji = map_emoji_for_holiday(name)
    else:
        holiday_type = "public"
        emoji = "🎉"

    return {
        "date": f"{year:04d}-{month:02d}-{day:02d}",
        "year": year,
        "month": month,
        "day": day,
        "name": name,
        "type": holiday_type,
        "description": description,
        "emoji": emoji,
        "source": "google_calendar_feed",
        "calendar_id": calendar_id,
    }
