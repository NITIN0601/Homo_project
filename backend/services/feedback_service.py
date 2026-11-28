"""Tenant-scoped patient feedback persistence."""

import logging
from typing import Any
from urllib.parse import quote

import httpx

from core.config import settings
from services.data_store import load_json, save_json
from services.supabase_service import get_headers, get_rest_url
from shared.http_pool import get_client

logger = logging.getLogger("feedback_service")

FEEDBACK_FILE = "patient_feedback.json"
FEEDBACK_TABLE = "patient_feedback"


class FeedbackStorageUnavailable(RuntimeError):
    """Raised when feedback cannot be persisted in the configured store."""


def _mock_records() -> list[dict[str, Any]]:
    return load_json(FEEDBACK_FILE, default=[], use_cache=False)


async def create_feedback(record: dict[str, Any]) -> dict[str, Any]:
    if settings.USE_MOCK_DATA:
        records = _mock_records()
        records.insert(0, record)
        save_json(FEEDBACK_FILE, records)
        return record

    try:
        client = await get_client()
        response = await client.post(
            f"{get_rest_url()}/{FEEDBACK_TABLE}",
            json=record,
            headers=get_headers(),
            timeout=4.0,
        )
    except httpx.RequestError as exc:
        logger.error("Feedback database connection failed for tenant %s.", record["hospital_id"])
        raise FeedbackStorageUnavailable("Feedback storage is unavailable.") from exc

    if response.status_code not in (200, 201):
        logger.error(
            "Feedback database insert failed for tenant %s with HTTP %s.",
            record["hospital_id"],
            response.status_code,
        )
        raise FeedbackStorageUnavailable("Feedback could not be saved.")
    rows = response.json()
    if not isinstance(rows, list) or not rows:
        raise FeedbackStorageUnavailable("Feedback storage did not confirm the saved record.")
    return rows[0]


async def list_feedback(hospital_id: str) -> list[dict[str, Any]]:
    if settings.USE_MOCK_DATA:
        return [
            item for item in _mock_records()
            if item.get("hospital_id", "").lower() == hospital_id.lower()
            and item.get("status") != "deleted"
        ]

    tenant_filter = quote(hospital_id, safe="")
    url = (
        f"{get_rest_url()}/{FEEDBACK_TABLE}?select=*&hospital_id=eq.{tenant_filter}"
        "&status=neq.deleted&order=submitted_at.desc&limit=200"
    )
    try:
        client = await get_client()
        response = await client.get(url, headers=get_headers(), timeout=4.0)
    except httpx.RequestError as exc:
        logger.error("Feedback database read failed for tenant %s.", hospital_id)
        raise FeedbackStorageUnavailable("Feedback storage is unavailable.") from exc

    if response.status_code != 200:
        logger.error(
            "Feedback database read failed for tenant %s with HTTP %s.",
            hospital_id,
            response.status_code,
        )
        raise FeedbackStorageUnavailable("Feedback storage is unavailable.")
    rows = response.json()
    if not isinstance(rows, list):
        raise FeedbackStorageUnavailable("Feedback storage returned an invalid response.")
    return rows


async def update_feedback_status(
    hospital_id: str,
    feedback_id: str,
    status: str,
) -> dict[str, Any] | None:
    if settings.USE_MOCK_DATA:
        records = _mock_records()
        record = next(
            (
                item for item in records
                if item.get("id") == feedback_id
                and item.get("hospital_id", "").lower() == hospital_id.lower()
            ),
            None,
        )
        if record is None:
            return None
        record["status"] = status
        save_json(FEEDBACK_FILE, records)
        return record

    tenant_filter = quote(hospital_id, safe="")
    feedback_filter = quote(feedback_id, safe="")
    url = (
        f"{get_rest_url()}/{FEEDBACK_TABLE}?id=eq.{feedback_filter}"
        f"&hospital_id=eq.{tenant_filter}"
    )
    try:
        client = await get_client()
        response = await client.patch(
            url,
            json={"status": status},
            headers=get_headers(),
            timeout=4.0,
        )
    except httpx.RequestError as exc:
        logger.error("Feedback moderation write failed for tenant %s.", hospital_id)
        raise FeedbackStorageUnavailable("Feedback storage is unavailable.") from exc

    if response.status_code not in (200, 204):
        logger.error(
            "Feedback moderation write failed for tenant %s with HTTP %s.",
            hospital_id,
            response.status_code,
        )
        raise FeedbackStorageUnavailable("Feedback could not be updated.")
    rows = response.json() if response.content else []
    return rows[0] if isinstance(rows, list) and rows else None


async def delete_feedback(hospital_id: str, feedback_id: str) -> bool:
    if settings.USE_MOCK_DATA:
        records = _mock_records()
        remaining = [
            item for item in records
            if not (
                item.get("id") == feedback_id
                and item.get("hospital_id", "").lower() == hospital_id.lower()
            )
        ]
        if len(remaining) == len(records):
            return False
        save_json(FEEDBACK_FILE, remaining)
        return True

    tenant_filter = quote(hospital_id, safe="")
    feedback_filter = quote(feedback_id, safe="")
    url = (
        f"{get_rest_url()}/{FEEDBACK_TABLE}?id=eq.{feedback_filter}"
        f"&hospital_id=eq.{tenant_filter}"
    )
    try:
        client = await get_client()
        response = await client.delete(url, headers=get_headers(), timeout=4.0)
    except httpx.RequestError as exc:
        logger.error("Feedback deletion failed for tenant %s.", hospital_id)
        raise FeedbackStorageUnavailable("Feedback storage is unavailable.") from exc

    if response.status_code not in (200, 204):
        logger.error(
            "Feedback deletion failed for tenant %s with HTTP %s.",
            hospital_id,
            response.status_code,
        )
        raise FeedbackStorageUnavailable("Feedback could not be deleted.")
    rows = response.json() if response.content else []
    return bool(rows) if isinstance(rows, list) else response.status_code == 204
