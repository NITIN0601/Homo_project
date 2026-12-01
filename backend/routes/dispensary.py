"""
Dispensary & Inventory Route Handlers.
Handles remedy catalogue, stock quantities, restock thresholds, and supplier batch numbers.
"""

from typing import Any

from core.config import settings
from core.security import get_current_user_optional, require_permission
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from schemas.dispensary import RestockRequest, UpdateInventoryItemRequest
from services.data_store import (
    get_all_inventory,
    restock_inventory_item,
    update_inventory_item,
)
from services.supabase_service import (
    PartnerInventoryUnprovisioned,
    PartnerInventoryUnavailable,
    fetch_inventory_from_supabase,
    fetch_partner_inventory,
    sync_inventory_to_supabase,
    update_inventory_item_in_supabase,
)

router = APIRouter(tags=["Dispensary & Inventory"])


@router.get("/hospitals/{hospital_id}/inventory", summary="Get partner inventory")
async def get_partner_inventory(
    hospital_id: str,
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    user: dict[str, Any] = Depends(require_permission("inventory.read", allow_super_admin=True)),
):
    if user.get("role") != "super_admin" and user.get("hospital_id") != hospital_id:
        raise HTTPException(status_code=403, detail="Inventory is outside the assigned partner.")
    try:
        return await fetch_partner_inventory(hospital_id, limit, offset)
    except PartnerInventoryUnprovisioned as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except PartnerInventoryUnavailable as exc:
        raise HTTPException(status_code=503, detail="Partner inventory is unavailable.") from exc


def _assert_inventory_tenant(item: dict[str, Any], user: dict[str, Any]) -> None:
    if user.get("role") == "super_admin" or (settings.USE_MOCK_DATA and user.get("role") == "admin"):
        return
    tenant_id = user.get("hospital_id")
    item_tenant = item.get("hospitalId") or item.get("hospital_id")
    if not isinstance(tenant_id, str) or not isinstance(item_tenant, str) or item_tenant != tenant_id:
        raise HTTPException(status_code=403, detail="Inventory item is outside the assigned partner.")


@router.get("/inventory", summary="Get dispensary inventory list (Priority 1: Supabase)")
async def get_inventory_endpoint(
    request: Request,
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    user: dict[str, Any] | None = Depends(get_current_user_optional),
):
    if not settings.USE_MOCK_DATA:
        raise HTTPException(status_code=503, detail="Use the partner inventory endpoint.")
    if user and user.get("role") == "staff":
        permissions = user.get("permissions")
        if not isinstance(permissions, list) or "inventory.read" not in permissions:
            raise HTTPException(status_code=403, detail="Tenant permission 'inventory.read' is required.")
    sb_items = await fetch_inventory_from_supabase()
    items = sb_items if sb_items else get_all_inventory()
    if user and user.get("role") != "super_admin":
        hospital_id = user.get("hospital_id")
    else:
        hospital_id = getattr(request.state, "hospital_id", None)
    if isinstance(hospital_id, str) and hospital_id and hospital_id != "default":
        items = [
            item for item in items
            if (item.get("hospitalId") or item.get("hospital_id") or "").lower() == hospital_id.lower()
        ]
    return items[offset : offset + limit]


@router.put("/inventory/{item_id}", summary="Update inventory remedy item (Priority 1: Supabase)")
async def update_inventory_endpoint(
    item_id: str,
    payload: UpdateInventoryItemRequest,
    user: dict[str, Any] = Depends(require_permission("inventory.manage", allow_super_admin=True)),
):
    if not settings.USE_MOCK_DATA:
        raise HTTPException(status_code=503, detail="Partner inventory updates are not configured.")
    data = payload.model_dump(exclude_none=True)
    inventory = await fetch_inventory_from_supabase()
    if not inventory:
        inventory = get_all_inventory()
    existing = next((item for item in inventory if item.get("id") == item_id), None)
    if not existing:
        raise HTTPException(status_code=404, detail="Inventory item not found")
    _assert_inventory_tenant(existing, user)
    sb_updated = await update_inventory_item_in_supabase(item_id, data)
    local_updated = update_inventory_item(item_id, data)
    if not sb_updated and not local_updated:
        raise HTTPException(status_code=404, detail="Inventory item not found")
    return sb_updated or local_updated


@router.post("/inventory/{item_id}/restock", summary="Restock remedy supply (Priority 1: Supabase)")
async def restock_inventory_endpoint(
    item_id: str,
    req: RestockRequest | None = None,
    user: dict[str, Any] = Depends(require_permission("inventory.manage", allow_super_admin=True)),
):
    if not settings.USE_MOCK_DATA:
        raise HTTPException(status_code=503, detail="Partner inventory updates are not configured.")
    inventory = await fetch_inventory_from_supabase()
    if not inventory:
        inventory = get_all_inventory()
    existing = next((item for item in inventory if item.get("id") == item_id), None)
    if not existing:
        raise HTTPException(status_code=404, detail="Inventory item not found")
    _assert_inventory_tenant(existing, user)
    qty = req.qty if req else 10
    updated = restock_inventory_item(item_id, qty)
    if not updated:
        raise HTTPException(status_code=404, detail="Inventory item not found")
    await sync_inventory_to_supabase(updated)
    return {"success": True, "item": updated}
