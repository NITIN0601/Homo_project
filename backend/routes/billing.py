"""
Billing & Invoicing Route Handlers.
Handles consultation invoices, payment submission, UTR verification,
and offline Luhn/UPI payment validation.
"""

from datetime import datetime, timezone
from typing import Any

from core.config import settings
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
    request: Request,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    user: dict[str, Any] | None = Depends(get_current_user_optional),
):
    if not settings.USE_MOCK_DATA:
        raise HTTPException(status_code=503, detail="Invoice reads require tenant-scoped durable billing storage.")
    all_invoices = get_all_invoices()
    hospital_id = getattr(request.state, "hospital_id", None)
    scoped = scope_items_to_patient_or_admin(
        all_invoices,
        user,
        id_fields=("patientId", "patientEmail"),
        hospital_id=hospital_id,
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
    hospital = get_hospital(hospital_id)
    if not data.get("currency"):
        data["currency"] = hospital.get("currency") or "INR"
    if not data.get("currencySymbol"):
        data["currencySymbol"] = hospital.get("currencySymbol") or "₹"
    if not data.get("hospital_id"):
        data["hospital_id"] = hospital.get("id", "agastya")

    return save_invoice(data)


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
    request: Request,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    user: dict[str, Any] | None = Depends(get_current_user_optional),
):
    if not settings.USE_MOCK_DATA:
        raise HTTPException(status_code=503, detail="Order reads require tenant-scoped durable fulfillment storage.")
    all_orders = get_all_orders()
    hospital_id = getattr(request.state, "hospital_id", None)
    scoped = scope_items_to_patient_or_admin(
        all_orders,
        user,
        id_fields=("customerEmail", "patientEmail", "userId"),
        hospital_id=hospital_id,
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
    if role == "staff":
        permissions = user.get("permissions")
        if not isinstance(permissions, list) or "orders.manage" not in permissions:
            raise HTTPException(status_code=403, detail="Tenant permission 'orders.manage' is required.")
        tenant_id = user.get("hospital_id")
        if not isinstance(tenant_id, str) or not tenant_id.strip():
            raise HTTPException(status_code=403, detail="Partner tenant is not assigned.")
        requested_tenant = data.get("hospital_id") or data.get("hospitalId")
        if requested_tenant and requested_tenant != tenant_id:
            raise HTTPException(status_code=403, detail="Cannot create an order for another partner.")
        data["hospital_id"] = tenant_id
    elif role == "admin":
        data.setdefault("hospital_id", user.get("hospital_id"))
    elif role not in ("patient", "super_admin"):
        raise HTTPException(status_code=403, detail="Order creation is not permitted for this account.")
    # HIPAA / Integrity guard: Non-admin patients can only place orders under their own email
    if role == "patient":
        user_email = user.get("email")
        if user_email:
            data["customerEmail"] = user_email
            data["patientEmail"] = user_email
    order_id = data.get("id") or f"ORD-{int(datetime.now(timezone.utc).timestamp() * 1000)}"
    data["id"] = order_id
    data.setdefault("status", "processing")
    data.setdefault("createdAt", datetime.now(timezone.utc).isoformat())
    save_order(data)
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

    html = f"""<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>Invoice {invoice_id} — {hosp_name}</title>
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
    <h1>{hosp_name}</h1>
    <p>Official {facility_label} Consultation &amp; Pharmacy Receipt</p>
  </div>
  <div class="meta">
    <div>
      <strong>Invoice No:</strong> {invoice_id}<br>
      <strong>Date:</strong> {target.get("date", datetime.now().strftime("%Y-%m-%d"))}<br>
      <strong>Status:</strong> {target.get("status", "Pending").upper()}
    </div>
    <div>
      <strong>Patient:</strong> {target.get("patientName", "Valued Patient")}<br>
      <strong>Email:</strong> {target.get("patientEmail", "N/A")}<br>
      <strong>Doctor:</strong> {target.get("doctorName", settings.DOCTOR_NAME)}
    </div>
  </div>
  <div class="card">
    <table>
      <thead>
        <tr><th>Description</th><th>Type</th><th style="text-align: right;">Amount</th></tr>
      </thead>
      <tbody>
        <tr>
          <td>{target.get("description", "Homeopathic Consultation & Prescription Review")}</td>
          <td>Consultation</td>
          <td style="text-align: right;">{curr_sym}{amount}</td>
        </tr>
      </tbody>
    </table>
    <div class="total">Total Due / Paid: {curr_sym}{amount}</div>
  </div>
</body>
</html>"""
    return Response(content=html, media_type="text/html")


@router.get("/logistics/track/{tracking_id}", summary="Track order shipment")
async def track_shipment_endpoint(tracking_id: str):
    orders = get_all_orders()
    hospital = get_hospital()
    default_courier = hospital.get("logistics", {}).get("defaultCourier", settings.DEFAULT_COURIER_PARTNER)
    shipping_origin = hospital.get("logistics", {}).get("shippingOrigin", f"{hospital.get('name')} Central Pharmacy")

    matching = next((o for o in orders if o.get("trackingId") == tracking_id or o.get("id") == tracking_id), None)
    if matching:
        return {
            "trackingId": tracking_id,
            "status": matching.get("status", "in_transit"),
            "courierPartner": matching.get("courierPartner", default_courier),
            "trackingSteps": matching.get("trackingSteps", []),
            "estimatedDelivery": matching.get("estimatedDelivery", "3-5 business days"),
        }
    return {
        "trackingId": tracking_id,
        "status": "in_transit",
        "courierPartner": default_courier,
        "trackingSteps": [
            {
                "status": "Order Placed & Verified",
                "location": shipping_origin,
                "timestamp": "Just now",
                "completed": True,
            },
            {
                "status": f"Handed over to {default_courier}",
                "location": "Sort Facility Hub",
                "timestamp": "In Progress",
                "completed": False,
                "active": True,
            },
        ],
        "estimatedDelivery": "3-5 business days",
    }
