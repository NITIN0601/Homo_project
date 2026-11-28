"""Validation helpers for tenant hostnames."""

import re
from typing import Any

_DOMAIN_LABEL = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$")


def normalize_tenant_domain(value: str | None) -> str | None:
    if value is None:
        return None

    domain = value.strip().lower().rstrip(".")
    if not domain:
        return None
    if len(domain) > 253 or not all(_DOMAIN_LABEL.fullmatch(label) for label in domain.split(".")):
        raise ValueError("Enter a valid tenant domain without a URL scheme or path.")
    return domain


def validate_tenant_host_availability(
    tenant_id: str,
    domain: str | None,
    hospitals: list[dict[str, Any]],
    exclude_tenant_id: str | None = None,
) -> None:
    requested_hosts = {tenant_id.strip().lower()}
    if domain:
        requested_hosts.add(domain)

    excluded_id = exclude_tenant_id.strip().lower() if exclude_tenant_id else None
    for hospital in hospitals:
        if not hospital.get("isActive", True):
            continue
        existing_id = str(hospital.get("id") or "").strip().lower()
        if excluded_id and existing_id == excluded_id:
            continue
        existing_hosts = {
            str(host).strip().lower().rstrip(".")
            for host in (
                hospital.get("id"),
                hospital.get("slug"),
                hospital.get("domain"),
                *(hospital.get("subdomains") or []),
            )
            if host
        }
        conflicts = requested_hosts & existing_hosts
        if conflicts:
            raise ValueError(f"Tenant host '{sorted(conflicts)[0]}' is already assigned.")
