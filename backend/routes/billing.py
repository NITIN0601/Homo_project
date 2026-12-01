"""
Billing & Invoicing Route Handlers.
Handles consultation invoices, payment submission, UTR verification,
and offline Luhn/UPI payment validation.
"""

from datetime import datetime, timezone
from decimal import Decimal
from html import escape, unescape
from typing import Any
from uuid import uuid4

from core.config import settings
from core.currency_utils import get_currency_info
from core.security import (
    get_current_user,
    get_current_user_optional,
    require_permission,
    scope_items_to_patient_or_admin,
)
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from schemas.billing import (
    CreateConsultationInvoiceRequest,
    CreateOrderRequest,
    PaymentValidateRequest,
    UpdateConsultationInvoiceRequest,
)
from services.data_store import (
    OrderAlreadyExistsError,
    get_all_invoices,
    get_all_orders,
    save_invoice,
    save_order,
    update_invoice,
)
from services.hospital_service import get_hospital
from services.payment_validator import PaymentValidator

router = APIRouter(tags=["Billing & Payments"])


@router.get("/consultation-invoices", summary="List all consultation invoices")
async def list_invoices_endpoint(
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    user: dict[str, Any] | None = Depends(get_current_user_optional),
):
    if not settings.USE_MOCK_DATA:
        raise HTTPException(status_code=503, detail="Invoice reads require tenant-scoped durable billing storage.")
    all_invoices = get_all_invoices()
    scoped = scope_items_to_patient_or_admin(
        all_invoices,
        user,
        id_fields=("patientId", "patientEmail"),
        required_permission="billing.read",
    )
    return scoped[offset : offset + limit]


@router.post("/consultation-invoices", summary="Create consultation invoice")
async def create_invoice_endpoint(
    request: Request,
    payload: CreateConsultationInvoiceRequest,
    user: dict[str, Any] = Depends(require_permission("billing.manage", allow_super_admin=True)),
):
    if not settings.USE_MOCK_DATA:
        raise HTTPException(status_code=503, detail="Invoice creation is unavailable until durable tenant-scoped billing storage is configured.")
    data = payload.model_dump(exclude_none=True)
    if not data.get("id"):
        data["id"] = f"INV-{int(datetime.now(timezone.utc).timestamp() * 1000)}"

    # Resolve currency, symbol, and hospital scope dynamically from onboarded hospital
    requested_hospital = data.get("hospital_id")
    if user.get("role") != "super_admin":
        hospital_id = user.get("hospital_id")
        if not isinstance(hospital_id, str) or not hospital_id.strip():
            raise HTTPException(status_code=403, detail="Partner tenant is not assigned.")
        if requested_hospital and requested_hospital != hospital_id:
            raise HTTPException(status_code=403, detail="Cannot create an invoice for another partner.")
    else:
        hospital_id = requested_hospital or getattr(request.state, "hospital_id", None) or user.get("hospital_id")
    if not isinstance(hospital_id, str) or not hospital_id.strip():
        raise HTTPException(status_code=422, detail="Select a partner for the invoice.")
    try:
        hospital = get_hospital(hospital_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    currency = hospital.get("currency")
    symbol = hospital.get("currencySymbol")
    if not currency or not symbol:
        raise HTTPException(status_code=422, detail="The partner's billing currency is not configured.")
    requested_currency = (data.get("currency") or currency).strip().upper()
    if requested_currency != currency:
        limits = hospital.get("featureLimits") or {}
        features = hospital.get("features") or {}
        role = user.get("role")
        allowed = limits.get("allowInvoiceCurrencyOverride") is True and (
            role in ("admin", "super_admin")
            or (features.get("allowInvoiceCurrencyOverride") is True
                and "billing.currency.override" in (user.get("permissions") or []))
        )
        if not allowed:
            raise HTTPException(status_code=403, detail="Currency overrides are not enabled for this account.")
        if not data.get("currencyAmountConfirmed"):
            raise HTTPException(status_code=422, detail="Confirm the manually entered amount in the selected currency.")
        try:
            currency_info = get_currency_info(requested_currency)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        currency, symbol = currency_info["code"], currency_info["symbol"]
    if data.get("currencySymbol") not in (None, symbol):
        raise HTTPException(status_code=422, detail="Currency symbol does not match the selected currency.")
    try:
        fraction_digits = get_currency_info(currency)["fractionDigits"]
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="The partner's billing currency is invalid.") from exc
    if Decimal(str(data["amount"])) % Decimal(1).scaleb(-fraction_digits) != 0:
        raise HTTPException(
            status_code=422,
            detail=f"{currency} amounts support at most {fraction_digits} decimal places.",
        )
    data["currency"] = currency
    data["currencySymbol"] = symbol
    if not data.get("hospital_id"):
        data["hospital_id"] = hospital["id"]

    if any(invoice.get("id") == data["id"] for invoice in get_all_invoices()):
        raise HTTPException(status_code=409, detail="Invoice ID already exists.")
    save_invoice(data)
    return data


@router.put("/consultation-invoices/{invoice_id}", summary="Update consultation invoice / submit payment")
async def update_invoice_endpoint(
    invoice_id: str,
    payload: UpdateConsultationInvoiceRequest,
    user: dict[str, Any] = Depends(require_permission("billing.manage", allow_super_admin=True)),
):
    if not settings.USE_MOCK_DATA:
        raise HTTPException(status_code=503, detail="Invoice updates are unavailable until durable tenant-scoped billing storage is configured.")
    target = next((item for item in get_all_invoices() if item.get("id") == invoice_id), None)
    if not target:
        raise HTTPException(status_code=404, detail="Invoice not found")
    if user.get("role") != "super_admin" and (
        target.get("hospital_id") or target.get("hospitalId")
    ) != user.get("hospital_id"):
        raise HTTPException(status_code=403, detail="Invoice belongs to another partner.")
    data = payload.model_dump(exclude_none=True)
    if any(field in data and data[field] != target.get(field) for field in ("currency", "currencySymbol")):
        raise HTTPException(status_code=409, detail="An existing invoice's currency cannot be changed.")
    if user.get("role") != "super_admin" and data.get("hospital_id") not in (None, user.get("hospital_id")):
        raise HTTPException(status_code=403, detail="Cannot move an invoice to another partner.")
    updated = update_invoice(invoice_id, data)
    if not updated:
        raise HTTPException(status_code=404, detail="Invoice not found")
    return updated


@router.post("/validate-payment", tags=["Payment Verification"])
async def validate_payment_endpoint(payload: PaymentValidateRequest):
    """
    Offline data-integrity verification for Visa, Mastercard, and UPI IDs.
    Enforces Luhn Mod-10 algorithm and structural regex patterns without network latency.
    """
    result = PaymentValidator.validate_payment(payload.method, payload.value)
    return result.to_dict()


# ─── Orders & 3rd Party Logistics API ─────────────────────────────────────────


@router.get("/orders", summary="List all orders")
async def list_orders_endpoint(
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    user: dict[str, Any] | None = Depends(get_current_user_optional),
):
    if not settings.USE_MOCK_DATA:
        raise HTTPException(status_code=503, detail="Order reads require tenant-scoped durable fulfillment storage.")
    all_orders = get_all_orders()
    scoped = scope_items_to_patient_or_admin(
        all_orders,
        user,
        id_fields=("customerEmail", "patientEmail", "userId"),
        required_permission="orders.read",
    )
    return scoped[offset : offset + limit]


@router.post("/orders/create", summary="Place medicine order")
@router.post("/orders", summary="Place medicine order (alias)")
async def create_order_endpoint(
    payload: CreateOrderRequest,
    user: dict[str, Any] = Depends(get_current_user),
):
    if not settings.USE_MOCK_DATA:
        raise HTTPException(status_code=503, detail="Order creation is unavailable until durable tenant-scoped fulfillment storage is configured.")
    data = payload.model_dump(exclude_none=True)
    role = user.get("role")
    if role not in ("patient", "staff", "admin", "super_admin"):
        raise HTTPException(status_code=403, detail="Order creation is not permitted for this account.")
    requested_tenant = data.get("hospital_id")
    tenant_id = requested_tenant if role == "super_admin" and requested_tenant else user.get("hospital_id")
    if not isinstance(tenant_id, str) or not tenant_id.strip():
        raise HTTPException(status_code=403, detail="Partner tenant is not assigned.")
    if role != "super_admin" and requested_tenant and requested_tenant.strip().lower() != tenant_id.strip().lower():
        raise HTTPException(status_code=403, detail="Cannot create an order for another partner.")
    data["hospital_id"] = tenant_id.strip()
    if role == "staff":
        permissions = user.get("permissions")
        if not isinstance(permissions, list) or "orders.manage" not in permissions:
            raise HTTPException(status_code=403, detail="Tenant permission 'orders.manage' is required.")
    if role == "patient":
        user_email = user.get("email")
        user_id = user.get("sub") or user.get("id")
        if not isinstance(user_id, str) or not user_id.strip():
            user_id = None
        if not isinstance(user_email, str) or not user_email.strip():
            user_email = None
        if not user_id and not user_email:
            raise HTTPException(status_code=403, detail="Patient identity is required.")
        data["patientId"] = user_id or user_email
        if user_id:
            data["userId"] = user_id
        elif user_email:
            data["ownerEmail"] = user_email
        if user_email:
            data["customerEmail"] = user_email
            data["patientEmail"] = user_email
        else:
            data.pop("customerEmail", None)
    order_id = data.get("id") or f"ORD-{uuid4().hex}"
    data["id"] = order_id
    data.setdefault("status", "processing")
    data.setdefault("createdAt", datetime.now(timezone.utc).isoformat())
    try:
        save_order(data)
    except OrderAlreadyExistsError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {
        "success": True,
        "message": f"Order #{order_id} recorded successfully.",
        "orderId": order_id,
        "order": data,
    }


@router.get("/consultation-invoices/{invoice_id}/export", summary="Export print-ready clinical invoice")
async def export_invoice_html(
    invoice_id: str,
    user: dict[str, Any] = Depends(require_permission("billing.read", allow_super_admin=True)),
):
    """Generates a print-ready, CSS-styled HTML clinical invoice with proper print margins."""
    if not settings.USE_MOCK_DATA:
        raise HTTPException(status_code=503, detail="Invoice export is unavailable until durable tenant-scoped billing storage is configured.")
    all_invoices = get_all_invoices()
    target = next((inv for inv in all_invoices if inv.get("id") == invoice_id), None)
    if not target:
        raise HTTPException(status_code=404, detail="Invoice not found")
    if user.get("role") != "super_admin" and (
        target.get("hospital_id") or target.get("hospitalId")
    ) != user.get("hospital_id"):
        raise HTTPException(status_code=403, detail="Invoice belongs to another partner.")

    hospital = get_hospital(target.get("hospital_id"))
    hosp_name = hospital.get("name", settings.HOSPITAL_NAME)
    facility_label = "Clinic" if hospital.get("facilityType") == "clinic" else "Hospital"
    curr_sym = target.get("currencySymbol") or hospital.get("currencySymbol") or "₹"
    amount = target.get("amount") or target.get("total") or 0.0

    # These fields are HTML-escaped by the current write schema; older records may contain raw text.
    def stored_text(value: Any) -> str:
        return escape(unescape(str(value)))

    html = f"""<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>Invoice {escape(str(invoice_id))} — {escape(str(hosp_name))}</title>
<style>
  @page {{ size: A4; margin: 20mm; }}
  @media print {{ body {{ -webkit-print-color-adjust: exact; }} }}
  body {{ font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #1e293b; line-height: 1.5; padding: 20px; }}
  .header {{ border-bottom: 2px solid #0284c7; padding-bottom: 12px; margin-bottom: 24px; }}
  .header h1 {{ margin: 0; color: #0369a1; font-size: 24px; }}
  .meta {{ display: flex; justify-content: space-between; margin-bottom: 24px; }}
  .card {{ background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px; margin-bottom: 16px; }}
  table {{ width: 100%; border-collapse: collapse; margin-top: 16px; }}
  th, td {{ padding: 10px 14px; text-align: left; border-bottom: 1px solid #e2e8f0; }}
  th {{ background: #f1f5f9; font-weight: 600; }}
  .total {{ text-align: right; font-size: 18px; font-weight: bold; margin-top: 16px; color: #0369a1; }}
</style>
</head>
<body onload="window.print()">
  <div class="header">
    <h1>{escape(str(hosp_name))}</h1>
    <p>Official {facility_label} Consultation &amp; Pharmacy Receipt</p>
  </div>
  <div class="meta">
    <div>
      <strong>Invoice No:</strong> {escape(str(invoice_id))}<br>
      <strong>Date:</strong> {escape(str(target.get("date", datetime.now().strftime("%Y-%m-%d"))))}<br>
      <strong>Status:</strong> {escape(str(target.get("status", "Pending")).upper())}
    </div>
    <div>
      <strong>Patient:</strong> {stored_text(target.get("patientName", "Valued Patient"))}<br>
      <strong>Email:</strong> {escape(str(target.get("patientEmail", "N/A")))}<br>
      <strong>Doctor:</strong> {stored_text(target.get("doctorName", settings.DOCTOR_NAME))}
    </div>
  </div>
  <div class="card">
    <table>
      <thead>
        <tr><th>Description</th><th>Type</th><th style="text-align: right;">Amount</th></tr>
      </thead>
      <tbody>
        <tr>
          <td>{stored_text(target.get("description", "Homeopathic Consultation & Prescription Review"))}</td>
          <td>Consultation</td>
          <td style="text-align: right;">{escape(str(curr_sym))}{escape(str(amount))}</td>
        </tr>
      </tbody>
    </table>
    <div class="total">Total Due / Paid: {escape(str(curr_sym))}{escape(str(amount))}</div>
  </div>
</body>
</html>"""
    return Response(content=html, media_type="text/html")


@router.get("/logistics/track/{tracking_id}", summary="Track order shipment")
async def track_shipment_endpoint(
    tracking_id: str,
    user: dict[str, Any] = Depends(get_current_user),
):
    if not settings.USE_MOCK_DATA:
        raise HTTPException(status_code=503, detail="Shipment tracking requires tenant-scoped durable fulfillment storage.")
    role = user.get("role")
    if role not in ("patient", "staff", "admin", "super_admin"):
        raise HTTPException(status_code=403, detail="Shipment tracking is not permitted for this account.")
    tenant_id = user.get("hospital_id")
    if role != "super_admin" and (not isinstance(tenant_id, str) or not tenant_id.strip()):
        raise HTTPException(status_code=403, detail="Partner tenant is not assigned.")
    if role == "staff" and (
        not isinstance(user.get("permissions"), list) or "orders.read" not in user["permissions"]
    ):
        raise HTTPException(status_code=404, detail="Shipment not found.")
    orders = scope_items_to_patient_or_admin(
        get_all_orders(use_cache=False),
        user,
        id_fields=("userId", "ownerEmail"),
        required_permission="orders.read",
    )
    if role == "patient":
        patient_ids = {
            value for value in (user.get("sub"), user.get("id"))
            if isinstance(value, str) and value.strip()
        }
        email = user.get("email")
        orders = [
            order for order in orders
            if (
                isinstance(order.get("userId"), str) and order["userId"] in patient_ids
            ) or (
                isinstance(email, str) and email.strip()
                and isinstance(order.get("ownerEmail"), str) and order["ownerEmail"] == email
            )
        ]
    matching = next((o for o in orders if o.get("trackingId") == tracking_id or o.get("id") == tracking_id), None)
    if not matching:
        raise HTTPException(status_code=404, detail="Shipment not found.")
    return {
        "trackingId": tracking_id,
        "status": matching.get("status"),
        "courierPartner": matching.get("courierPartner"),
        "trackingSteps": matching.get("trackingSteps", []),
        "estimatedDelivery": matching.get("estimatedDelivery"),
    }
