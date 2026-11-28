import type { HospitalTenantConfig } from "@core/types/tenant";
import { validateTenantConfig } from "./tenantSchema";
import { tenantConfigCache } from "./tenantConfigCache";
import { apiFetch, USE } from "../../api/client/httpClient";

export async function fetchRemoteTenantConfig(tenantId: string): Promise<HospitalTenantConfig> {
  const cached = tenantConfigCache.get(tenantId);
  if (cached) return cached;

  if (!USE) {
    throw new Error("Tenant configuration backend is not configured.");
  }

  const response = await apiFetch<HospitalTenantConfig>(
    `/hospitals/${encodeURIComponent(tenantId)}`,
  );
  const validation = validateTenantConfig(response);
  if (!validation.isValid) {
    throw new Error(`Tenant '${tenantId}' configuration is invalid: ${validation.errors.join(", ")}`);
  }
  tenantConfigCache.set(tenantId, response);
  return response;
}

export async function fetchRemoteTenantDirectory(): Promise<HospitalTenantConfig[]> {
  if (!USE) {
    throw new Error("Tenant configuration backend is not configured.");
  }
  const tenants = await apiFetch<HospitalTenantConfig[]>("/hospitals?active_only=true");
  if (!Array.isArray(tenants) || tenants.some((tenant) => !validateTenantConfig(tenant).isValid)) {
    throw new Error("The backend returned an invalid tenant directory.");
  }
  for (const tenant of tenants) {
    tenantConfigCache.set(tenant.id, tenant);
  }
  return tenants;
}

export async function updateRemoteTenantCustomization(hospitalId: string, payload: Record<string, unknown>) {
  if (!USE) {
    throw new Error("Tenant configuration backend is not configured.");
  }
  return apiFetch<{ status: string; message: string; hospital: Record<string, unknown> }>(
    `/hospitals/${encodeURIComponent(hospitalId)}/customization`,
    {
      method: "PUT",
      body: JSON.stringify(payload),
    },
  );
}
