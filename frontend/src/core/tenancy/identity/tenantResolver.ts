import type { HospitalTenantConfig } from "@core/types/tenant";
import { HOSPITAL_TENANTS, DEFAULT_HOSPITAL_TENANT } from "../../config/tenants";

let selectedTenantId: string | undefined;

export function setSelectedTenantId(id: string | undefined): void {
  selectedTenantId = id;
}

export function getSelectedTenantId(): string | undefined {
  return selectedTenantId;
}

export interface TenantResolutionContext {
  hostname?: string;
  queryParamTenant?: string;
  userActiveHospitalId?: string | null;
  userAuthorizedHospitals?: string[];
}

export function resolveTenantFromConfigs(
  tenants: HospitalTenantConfig[],
  context: TenantResolutionContext,
): HospitalTenantConfig | undefined {
  const explicitTenantId = context.userActiveHospitalId || context.queryParamTenant;
  if (explicitTenantId) {
    const match = tenants.find((tenant) =>
      tenant.id.toLowerCase() === explicitTenantId.toLowerCase() ||
      tenant.slug.toLowerCase() === explicitTenantId.toLowerCase(),
    );
    if (match) return match;
  }

  const hostname = (context.hostname || "").toLowerCase().split(":")[0].replace(/\.$/, "");
  if (!hostname) return undefined;
  const exactDomainMatch = tenants.find((tenant) => tenant.domain?.toLowerCase() === hostname);
  if (exactDomainMatch) return exactDomainMatch;
  return tenants.find((tenant) =>
    tenant.subdomains?.some((subdomain) =>
      hostname === subdomain.toLowerCase() || hostname.startsWith(`${subdomain.toLowerCase()}.`),
    ),
  );
}

/**
 * Resolves active hospital tenant according to dual-resolution rules:
 * 0. Query Parameter: ?tenant=... or ?hospital=...
 * 1. Option B: Active User Context (if logged in and authorized)
 * 2. Option A: Domain / Subdomain matching from hostname
 * 3. Fallback: Default configured general healthcare tenant
 */
export function resolveActiveHospitalTenant(ctx?: TenantResolutionContext): HospitalTenantConfig {
  // ── 0. Query Parameter Override (?tenant=... or ?hospital=...) ───────────────
  // Security Hardening: In production builds, disable reading ?tenant= from window.location
  // to prevent tenant-spoofing and phishing vectors.
  const allowWindowQuery = !import.meta.env.PROD;
  const windowQueryTenant =
    allowWindowQuery && typeof window !== "undefined" && window.location?.search
      ? new URLSearchParams(window.location.search).get("tenant") ||
        new URLSearchParams(window.location.search).get("hospital")
      : null;

  const queryTenant = ctx?.queryParamTenant || windowQueryTenant;
  if (queryTenant && HOSPITAL_TENANTS[queryTenant.toLowerCase()]) {
    return HOSPITAL_TENANTS[queryTenant.toLowerCase()];
  }

  if (!ctx) {
    if (typeof window !== "undefined") {
      ctx = { hostname: window.location.hostname };
    } else {
      return DEFAULT_HOSPITAL_TENANT;
    }
  }

  // ── 1. Option B: Auth / Session Context ─────────────────────────────────────
  const activeHospId = ctx.userActiveHospitalId;
  if (activeHospId) {
    const userTenantId = activeHospId.toLowerCase();
    const authorizedList = ctx.userAuthorizedHospitals;
    // Verify user authorization if authorized list is present
    if (!authorizedList || authorizedList.includes(userTenantId)) {
      if (HOSPITAL_TENANTS[userTenantId]) {
        return HOSPITAL_TENANTS[userTenantId];
      }
    }
  }

  // ── 2. Option A: Domain / Subdomain Resolution ──────────────────────────────
  const hostname = (ctx.hostname || (typeof window !== "undefined" ? window.location.hostname : "")).toLowerCase().split(":")[0].replace(/\.$/, "");
  const tenants = Object.values(HOSPITAL_TENANTS) as HospitalTenantConfig[];
  const exactDomainMatch = tenants.find((tenant) => tenant.domain?.toLowerCase() === hostname);
  if (exactDomainMatch) return exactDomainMatch;

  for (const tenant of tenants) {
    // Subdomain matching
    if (tenant.subdomains) {
      for (const sub of tenant.subdomains) {
        if (hostname.startsWith(`${sub.toLowerCase()}.`) || hostname === sub.toLowerCase()) {
          return tenant;
        }
      }
    }
  }

  // ── 3. Fallback to default configured clinic tenant ─────────────────────────
  return DEFAULT_HOSPITAL_TENANT;
}

