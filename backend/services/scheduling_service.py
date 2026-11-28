"""Shared doctor availability and reception-capacity calculations."""

import re
from datetime import datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


def normalize_slot(value: str) -> str:
    match = re.fullmatch(r"\s*(\d{1,2}):(\d{2})(?:\s*(AM|PM))?(?:\s+IST)?\s*", value, re.I)
    if not match:
        raise ValueError("Use a valid HH:MM or AM/PM consultation time.")
    hour, minute = int(match[1]), int(match[2])
    meridiem = (match[3] or "").upper()
    if minute > 59 or hour > (12 if meridiem else 23) or (meridiem and hour == 0):
        raise ValueError("Invalid consultation time.")
    if meridiem:
        hour = hour % 12 + (12 if meridiem == "PM" else 0)
    return f"{hour:02}:{minute:02}"


def _day_allowed(day: str, days: str | None) -> bool:
    if not days:
        return True
    text = days.lower()
    if any(word in text for word in ("all days", "every day", "daily")):
        return True
    weekdays = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
    match = re.search(r"(mon|tue|wed|thu|fri|sat|sun)[a-z]*\s*(?:[-–—]|to)\s*(mon|tue|wed|thu|fri|sat|sun)[a-z]*", text)
    if match:
        first, last, current = weekdays.index(match[1]), weekdays.index(match[2]), weekdays.index(day[:3].lower())
        if (first <= current <= last if first <= last else current >= first or current <= last):
            return True
    return day[:3].lower() in text


def operational_slots(hospital: dict, doctor: dict, date: str) -> list[str]:
    hours = hospital.get("hours") or {}
    availability = doctor.get("availability") or {}
    schedule = availability.get("schedule") or {}
    day = datetime.strptime(date, "%Y-%m-%d").strftime("%A")
    if (day.lower() in {d.lower() for d in schedule.get("offDays", [])}
            or date in schedule.get("holidays", [])
            or not _day_allowed(day, availability.get("days") or hours.get("availableDays"))
            or (day == "Sunday" and hours.get("sundayPolicy") == "Closed")):
        return []
    step = int(hours.get("consultationSlotMinutes") or 30)
    if step <= 0:
        raise ValueError("Consultation slot duration must be positive.")
    result = []
    for session in ("morning", "evening"):
        display = availability.get(f"{session}Hours") or hours.get(f"{session}Display")
        if display:
            parts = re.split(r"\s*(?:[-–—]|\bto\b)\s*", display, maxsplit=1)
            if len(parts) != 2:
                raise ValueError("Configure a valid consultation session start and end.")
            start, end = map(normalize_slot, parts)
        elif hours.get(f"{session}Start") and hours.get(f"{session}End"):
            start = normalize_slot(hours[f"{session}Start"])
            end = normalize_slot(hours[f"{session}End"])
        else:
            continue
        cursor = datetime.strptime(start, "%H:%M")
        stop = datetime.strptime(end, "%H:%M")
        if cursor >= stop:
            raise ValueError("Consultation session end must be later than its start.")
        while cursor + timedelta(minutes=step) <= stop:
            result.append(cursor.strftime("%H:%M"))
            cursor += timedelta(minutes=step)
    return sorted(set(result))


def slot_start(hospital: dict, date: str, slot: str) -> datetime:
    timezone = (hospital.get("hours") or {}).get("timezone")
    if not timezone:
        raise ValueError("Configure the hospital scheduling timezone before booking.")
    try:
        return datetime.fromisoformat(f"{date}T{normalize_slot(slot)}:00").replace(tzinfo=ZoneInfo(timezone))
    except ZoneInfoNotFoundError as exc:
        raise ValueError("Configure a valid hospital IANA scheduling timezone.") from exc


def validate_doctor_schedule(hospital: dict, availability: dict) -> None:
    schedule = availability.get("schedule") or {}
    weekdays = {"monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday", "all days"}
    for key in ("offDays", "walkinDays", "appointmentOnlyDays"):
        if any(day.lower() not in weekdays for day in schedule.get(key, [])):
            raise ValueError("Use weekday names Monday through Sunday in the physician schedule.")
    for date in schedule.get("holidays", []):
        datetime.strptime(date, "%Y-%m-%d")
    if not (hospital.get("hours") or {}).get("timezone"):
        if availability.get("morningHours") or availability.get("eveningHours"):
            raise ValueError("Configure the hospital timezone before adding consultation hours.")
        return
    slot_start(hospital, datetime.now().date().isoformat(), "00:00")
    for offset in range(7):
        date = (datetime.now() + timedelta(days=offset)).date().isoformat()
        operational_slots(hospital, {"availability": {**availability, "schedule": {}, "days": "daily"}}, date)


def appointment_overlaps_slot(appointment: dict, hospital: dict, date: str, slot: str, end_slot: str | None = None) -> bool:
    duration = timedelta(minutes=int((hospital.get("hours") or {}).get("consultationSlotMinutes") or 30))
    start = slot_start(hospital, date, slot)
    existing_date = appointment.get("hospitalDate") or appointment.get("date")
    existing_slot = appointment.get("hospitalSlot") or appointment.get("slot") or appointment.get("time")
    if not existing_date or not existing_slot:
        raise ValueError("An existing appointment is missing its scheduling date or time.")
    existing_start = slot_start(hospital, existing_date, existing_slot)
    existing_end = existing_start + duration
    if appointment.get("end_time"):
        end = datetime.fromisoformat(appointment["end_time"].replace("Z", "+00:00"))
        if end.tzinfo is None:
            end = end.replace(tzinfo=existing_start.tzinfo)
        existing_end = end
    requested_end = slot_start(hospital, date, end_slot) if end_slot else start + duration
    return start < existing_end and existing_start < requested_end


def block_covers_slot(block: dict, slot: str, slot_minutes: int = 30) -> bool:
    if block.get("allDay") is not False:
        return True
    slot = normalize_slot(slot)
    if block.get("slots"):
        return slot in [normalize_slot(value) for value in block["slots"]]
    if block.get("startTime") and block.get("endTime"):
        def minutes(value: str) -> int:
            hour, minute = map(int, normalize_slot(value).split(":"))
            return hour * 60 + minute
        return minutes(block["startTime"]) < minutes(slot) + slot_minutes and minutes(slot) < minutes(block["endTime"])
    raise ValueError("Partial calendar blocks require selected slots or a valid time window.")


def slot_capacity(
    hospital: dict, doctors: list[dict], appointments: list[dict], blocks: list[dict],
    date: str, slot: str, exclude_id: str | None = None,
) -> dict[str, Any]:
    slot = normalize_slot(slot)
    hospital_id = hospital["id"]
    relevant = [
        a for a in appointments
        if (a.get("hospitalId") or a.get("hospital_id") or "default") == hospital_id
        and a.get("id") != exclude_id and a.get("status") not in ("Cancelled", "No-Show")
        and appointment_overlaps_slot(a, hospital, date, slot)
    ]
    available = []
    for doctor in doctors:
        if slot not in operational_slots(hospital, doctor, date):
            continue
        blocked = any(
            (b.get("hospitalId") or "default") == hospital_id and b.get("date") == date
            and (not b.get("doctorId") or b["doctorId"] == doctor["id"])
            and block_covers_slot(b, slot, int((hospital.get("hours") or {}).get("consultationSlotMinutes") or 30))
            for b in blocks
        )
        if not blocked and not any(a.get("doctorId") == doctor["id"] for a in relevant):
            available.append(doctor["id"])
    pending = sum(not a.get("doctorId") for a in relevant)
    capacity = max(0, len(available) - pending)
    return {"date": date, "slot": slot, "start_time": slot_start(hospital, date, slot).isoformat(),
            "available_doctor_ids": available if capacity else [], "available_capacity": capacity,
            "remaining_doctor_ids": available, "reserved_count": pending}
