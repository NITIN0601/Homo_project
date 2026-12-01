"""
Local data persistence store for clinic appointments, invoices, blocked dates, and visit summaries.
Synchronizes with shared dev-cache so Frontend (Vite) and Backend (FastAPI) share identical state.
"""

import copy
import fcntl
import json
import logging
import os
import tempfile
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from core.config import settings

logger = logging.getLogger("data_store")

ROOT_DIR = Path(__file__).resolve().parent.parent.parent
BACKEND_DATA_DIR = Path(__file__).resolve().parent.parent / "data"

# Ensure primary persistent data directory exists
BACKEND_DATA_DIR.mkdir(parents=True, exist_ok=True)

# In-memory LRU read-cache with TTL (Phase 2 Concurrency Scalability)
_CACHE: dict[str, tuple[Any, float]] = {}
CACHE_TTL = 3.0  # seconds


class PersistenceError(RuntimeError):
    """Raised when a JSON persistence operation cannot be completed safely."""


@contextmanager
def _store_lock(path: Path, shared: bool):
    lock_path = path.with_name(f"{path.name}.lock")
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    with open(lock_path, "a", encoding="utf-8") as lock_file:
        lock_type = fcntl.LOCK_SH if shared else fcntl.LOCK_EX
        fcntl.flock(lock_file.fileno(), lock_type)
        try:
            yield
        finally:
            fcntl.flock(lock_file.fileno(), fcntl.LOCK_UN)


class InterProcessLock:
    """
    Dual-layer concurrency lock combining threading.Lock (intra-process threads)
    and fcntl.flock (inter-process OS kernel locks for multi-worker scaling).
    """

    def __init__(self, lock_file: str = "booking.lock"):
        self.lock_path = BACKEND_DATA_DIR / lock_file
        self._thread_lock = threading.Lock()
        self._fd = None

    def __enter__(self):
        self._thread_lock.acquire()
        try:
            self._fd = open(self.lock_path, "a")
            fcntl.flock(self._fd.fileno(), fcntl.LOCK_EX)
            return self
        except Exception:
            self._thread_lock.release()
            raise

    def __exit__(self, exc_type, exc_val, exc_tb):
        try:
            if self._fd:
                try:
                    fcntl.flock(self._fd.fileno(), fcntl.LOCK_UN)
                except OSError:
                    pass
                self._fd.close()
                self._fd = None
        finally:
            self._thread_lock.release()


def _get_primary_path(filename: str | Path) -> Path:
    """Primary Source of Truth (SSOT) on-prem disk store."""
    p = Path(filename)
    if p.is_absolute():
        return p
    return BACKEND_DATA_DIR / p.name


def load_json(filename: str | Path, default: Any = None, use_cache: bool = True) -> Any:
    """
    Loads JSON data prioritizing backend/data as SSOT.
    Protected with shared file lock and high-speed in-memory TTL caching.
    """
    primary_path = _get_primary_path(filename)
    cache_key = str(primary_path)
    now = time.monotonic()
    if use_cache and settings.USE_MOCK_DATA and cache_key in _CACHE:
        val, cached_time = _CACHE[cache_key]
        if now - cached_time < CACHE_TTL:
            return copy.deepcopy(val)

    if primary_path.exists():
        try:
            with _store_lock(primary_path, shared=True):
                with open(primary_path, encoding="utf-8") as f:
                    data = json.load(f)
                    _CACHE[cache_key] = (copy.deepcopy(data), now)
                    return data
        except (OSError, json.JSONDecodeError) as exc:
            logger.error("Unable to read data file %s.", primary_path.name)
            raise PersistenceError(f"Unable to read data file {primary_path.name}.") from exc

    fallback_val = default
    if default is not None:
        save_json(filename, fallback_val)
    _CACHE[cache_key] = (copy.deepcopy(fallback_val), now)
    return fallback_val


def save_json(filename: str | Path, data: Any) -> None:
    """
    Persists JSON data to primary backend/data store atomically.
    Uses tempfile + atomic rename (os.replace) with exclusive file lock
    to prevent file corruption under concurrent parallel access.
    """
    primary_path = _get_primary_path(filename)
    cache_key = str(primary_path)
    dir_name = primary_path.parent
    temp_name: str | None = None
    try:
        dir_name.mkdir(parents=True, exist_ok=True)
        with _store_lock(primary_path, shared=False):
            with tempfile.NamedTemporaryFile("w", dir=dir_name, delete=False, encoding="utf-8") as tf:
                temp_name = tf.name
                json.dump(data, tf, indent=2, default=str)
                tf.flush()
                os.fsync(tf.fileno())
            os.replace(temp_name, str(primary_path))
            if settings.USE_MOCK_DATA:
                _CACHE[cache_key] = (copy.deepcopy(data), time.monotonic())
            else:
                _CACHE.pop(cache_key, None)
    except Exception as exc:
        logger.error("Unable to persist data file %s.", primary_path.name)
        if temp_name and os.path.exists(temp_name):
            try:
                os.remove(temp_name)
            except OSError:
                logger.error("Unable to remove temporary data file for %s.", primary_path.name)
        raise PersistenceError(f"Unable to persist data file {primary_path.name}.") from exc


# ─── Appointments Store ───────────────────────────────────────────────────────

APPOINTMENTS_FILE = "appointments_sync.json"


def get_all_appointments(hospital_id: str | None = None, *, use_cache: bool = True) -> list[dict[str, Any]]:
    all_apts = load_json(APPOINTMENTS_FILE, default=[], use_cache=use_cache)
    if hospital_id and hospital_id != "default":
        target = hospital_id.strip().lower()
        return [
            a
            for a in all_apts
            if (a.get("hospitalId") or a.get("hospital_id") or "default").strip().lower() == target
        ]
    return all_apts


def save_appointment(appointment: dict[str, Any]) -> list[dict[str, Any]]:
    current = get_all_appointments(use_cache=False)
    # Check if exists to update
    existing_idx = next((i for i, a in enumerate(current) if a.get("id") == appointment.get("id")), None)
    if existing_idx is not None:
        current[existing_idx] = {**current[existing_idx], **appointment}
    else:
        current.insert(0, appointment)
    save_json(APPOINTMENTS_FILE, current)
    return current


def update_appointment_status(appointment_id: str, new_status: str) -> dict[str, Any] | None:
    current = get_all_appointments()
    target = next((a for a in current if a.get("id") == appointment_id), None)
    if target:
        target["status"] = new_status
        save_json(APPOINTMENTS_FILE, current)
        return target
    return None


# ─── Consultation Invoices Store ──────────────────────────────────────────────

INVOICES_FILE = "invoices_sync.json"


def get_all_invoices(hospital_id: str | None = None) -> list[dict[str, Any]]:
    all_invs = load_json(INVOICES_FILE, default=[])
    if hospital_id and hospital_id != "default":
        target = hospital_id.strip().lower()
        return [
            i
            for i in all_invs
            if (i.get("hospitalId") or i.get("hospital_id") or "default").strip().lower() == target
        ]
    return all_invs


def save_invoice(invoice: dict[str, Any]) -> list[dict[str, Any]]:
    current = get_all_invoices()
    existing_idx = next((i for i, inv in enumerate(current) if inv.get("id") == invoice.get("id")), None)
    if existing_idx is not None:
        current[existing_idx] = {**current[existing_idx], **invoice}
    else:
        current.insert(0, invoice)
    save_json(INVOICES_FILE, current)
    return current


def update_invoice(invoice_id: str, updates: dict[str, Any]) -> dict[str, Any] | None:
    current = get_all_invoices()
    target = next((inv for inv in current if inv.get("id") == invoice_id), None)
    if target:
        target.update(updates)
        save_json(INVOICES_FILE, current)
        return target
    return None


# ─── Blocked Dates Store ──────────────────────────────────────────────────────

BLOCKED_DATES_FILE = "calendar_sync.json"


def get_all_blocked_dates(*, use_cache: bool = True) -> list[dict[str, Any]]:
    return load_json(BLOCKED_DATES_FILE, default=[], use_cache=use_cache)


def save_blocked_dates(dates: list[dict[str, Any]]) -> list[dict[str, Any]]:
    save_json(BLOCKED_DATES_FILE, dates)
    return dates


# ─── Visit Summaries Store ────────────────────────────────────────────────────

VISIT_SUMMARIES_FILE = "visits_sync.json"


def get_all_visit_summaries() -> dict[str, Any]:
    return load_json(VISIT_SUMMARIES_FILE, default={})


def save_visit_summary(patient_id: str, visit_record: dict[str, Any]) -> dict[str, Any]:
    current = get_all_visit_summaries()
    patient_file = current.get(
        patient_id, {"patientId": patient_id, "patientName": visit_record.get("patientName", "Patient"), "visits": []}
    )
    visits = patient_file.get("visits", [])
    visits.insert(0, visit_record)
    patient_file["visits"] = visits
    current[patient_id] = patient_file
    save_json(VISIT_SUMMARIES_FILE, current)
    return current


def get_patient_medical_file(patient_id: str) -> dict[str, Any] | None:
    summaries = get_all_visit_summaries()
    if patient_id in summaries:
        return summaries[patient_id]
    if settings.USE_MOCK_DATA:
        return {"patientId": patient_id, "patientName": f"Patient ({patient_id})", "visits": []}
    return None


def get_patient_prescribed_remedies(patient_id: str) -> list[dict[str, Any]]:
    patient_file = get_patient_medical_file(patient_id)
    if not patient_file or not patient_file.get("visits"):
        return []
    remedies = []
    seen = set()
    for v in patient_file.get("visits", []):
        for rem in v.get("prescribedRemedies", []):
            med_id = rem.get("medicineId") or rem.get("id") or rem.get("medicineName")
            if med_id not in seen:
                seen.add(med_id)
                remedies.append(rem)
    return remedies


# ─── Inventory Store ─────────────────────────────────────────────────────────

INVENTORY_FILE = "inventory_sync.json"


def get_all_inventory() -> list[dict[str, Any]]:
    return load_json(INVENTORY_FILE, default=[])


def update_inventory_item(item_id: str, updates: dict[str, Any]) -> dict[str, Any] | None:
    current = get_all_inventory()
    target = next((item for item in current if item.get("id") == item_id), None)
    if target:
        target.update(updates)
        save_json(INVENTORY_FILE, current)
        return target
    # If not found, add it
    new_item = {"id": item_id, **updates}
    current.append(new_item)
    save_json(INVENTORY_FILE, current)
    return new_item


def restock_inventory_item(item_id: str, qty: int) -> dict[str, Any] | None:
    current = get_all_inventory()
    target = next((item for item in current if item.get("id") == item_id), None)
    if target:
        target["stockQty"] = target.get("stockQty", 0) + qty
        save_json(INVENTORY_FILE, current)
        return target
    return None


# ─── WhatsApp Settings Store ──────────────────────────────────────────────────

WHATSAPP_CONFIG_FILE = "whatsapp_settings.json"


def get_whatsapp_config() -> dict[str, Any]:
    return load_json(
        WHATSAPP_CONFIG_FILE,
        default={
            "doctorName": settings.DOCTOR_SHORT_NAME,
            "whatsappNumber": settings.HOSPITAL_PHONE,
            "autoNotifyRegistration": True,
            "autoNotifyPrescriptions": True,
        },
    )


def save_whatsapp_config(config: dict[str, Any]) -> dict[str, Any]:
    save_json(WHATSAPP_CONFIG_FILE, config)
    return config


# ─── Orders Store ─────────────────────────────────────────────────────────────

ORDERS_FILE = "orders_sync.json"


class OrderAlreadyExistsError(ValueError):
    """Raised when an order ID is already in use."""


def get_all_orders(*, use_cache: bool = True) -> list[dict[str, Any]]:
    return load_json(ORDERS_FILE, default=[], use_cache=use_cache)


def save_order(order: dict[str, Any]) -> list[dict[str, Any]]:
    """Insert an order without allowing an existing ID to be overwritten."""
    with InterProcessLock("orders-create.lock"):
        current = get_all_orders(use_cache=False)
        if any(existing.get("id") == order.get("id") for existing in current):
            raise OrderAlreadyExistsError("Order ID already exists.")
        current.insert(0, order)
        save_json(ORDERS_FILE, current)
    return current
