"""
Dispensary & Pharmacy Stock Request Schemas.
"""

from pydantic import BaseModel, Field


class RestockRequest(BaseModel):
    qty: int = Field(default=10, ge=1, le=1000)


class PartnerInventoryRow(BaseModel):
    hospital_id: str = Field(strict=True)
    id: str = Field(strict=True)
    name: str = Field(strict=True)
    potency: str = Field(strict=True)
    formulation: str = Field(strict=True)
    price_inr: float = Field(strict=True, ge=0, allow_inf_nan=False)
    category: str = Field(strict=True)
    stock_qty: int = Field(strict=True, ge=0)
    reorder_qty: int = Field(strict=True, ge=0)
    supplier: str = Field(strict=True)
    last_restocked: str | None = None
    expiry_date: str | None = None
    batch_number: str = Field(strict=True)
    is_active: bool = Field(strict=True)


class UpdateInventoryItemRequest(BaseModel):
    name: str | None = None
    potency: str | None = None
    form: str | None = None
    stock: int | None = Field(default=None, ge=0)
    price: float | None = Field(default=None, ge=0.0)
    price_inr: float | None = Field(default=None, ge=0.0)
    priceINR: float | None = Field(default=None, ge=0.0)
    category: str | None = None
    supplierBatch: str | None = None
    expiryDate: str | None = None
