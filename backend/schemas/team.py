"""Tenant-team request schemas."""

from pydantic import BaseModel, Field


class CreateTenantRoleRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=80)
    permissions: list[str] = Field(..., min_length=1)
