import { describe, it, expect } from "vitest";
import { resolveActiveHospitalTenant, resolveTenantFromConfigs } from "../core/tenancy/identity/tenantResolver";
import { HOSPITAL_TENANTS, DEFAULT_HOSPITAL_TENANT, getHospitalTenantById } from "../core/config/tenants";

describe("Phase 2: Multi-Hospital Tenant Resolution & Isolation", () => {
  describe("Option A: Domain / Subdomain Resolution", () => {
    it("resolves backend tenant configuration by custom domain and tenant slug subdomain", () => {
      const clinic = {
        ...DEFAULT_HOSPITAL_TENANT,
        id: "clinic-a",
        slug: "clinic-a",
        domain: "clinic-a.example.com",
        subdomains: ["clinic-a"],
      };

      expect(resolveTenantFromConfigs([clinic], { hostname: "clinic-a.example.com" })).toBe(clinic);
      expect(resolveTenantFromConfigs([clinic], { hostname: "clinic-a.platform.example" })).toBe(clinic);
    });

    it("prefers an exact custom domain over another tenant's matching subdomain alias", () => {
      const aliasTenant = {
        ...DEFAULT_HOSPITAL_TENANT,
        id: "legacy",
        slug: "legacy",
        domain: "legacy.example.com",
        subdomains: ["clinic"],
      };
      const exactTenant = {
        ...DEFAULT_HOSPITAL_TENANT,
        id: "clinic-a",
        slug: "clinic-a",
        domain: "clinic-a.example.com",
        subdomains: ["clinic-a"],
      };

      expect(resolveTenantFromConfigs([aliasTenant, exactTenant], { hostname: "clinic-a.example.com" }))
        .toBe(exactTenant);
    });

    it("resolves www for a configured custom domain without overriding an exact domain", () => {
      const clinic = {
        ...DEFAULT_HOSPITAL_TENANT,
        id: "clinic",
        slug: "clinic",
        domain: "clinic.example.com",
        subdomains: [],
      };
      const wwwTenant = { ...clinic, id: "www-clinic", domain: "www.clinic.example.com" };
      expect(resolveTenantFromConfigs([clinic], { hostname: "WWW.CLINIC.EXAMPLE.COM." })).toBe(clinic);
      expect(resolveTenantFromConfigs([clinic, wwwTenant], { hostname: "www.clinic.example.com" })).toBe(wwwTenant);
      expect(resolveTenantFromConfigs([clinic], { hostname: "www.clinic.example.com.attacker.test" })).toBeUndefined();
    });

    it("does not treat a shorter legacy alias as a tenant slug subdomain", () => {
      const aliasTenant = {
        ...DEFAULT_HOSPITAL_TENANT,
        id: "legacy",
        slug: "legacy",
        domain: "legacy.example.com",
        subdomains: ["clinic"],
      };
      const clinic = {
        ...DEFAULT_HOSPITAL_TENANT,
        id: "clinic-a",
        slug: "clinic-a",
        domain: undefined,
        subdomains: ["clinic-a"],
      };

      expect(resolveTenantFromConfigs([aliasTenant, clinic], { hostname: "clinic-a.platform.example" }))
        .toBe(clinic);
    });

    it("resolves agastya tenant when hostname contains agastya", () => {
      const tenant = resolveActiveHospitalTenant({ hostname: "agastya.homoeoclinic.com" });
      expect(tenant.id).toBe("agastya");
      expect(tenant.name).toContain("Agastya");
      expect(tenant.features.enableECommerce).toBe(true);
    });

    it("resolves apollo tenant when hostname contains apollo domain", () => {
      const tenant = resolveActiveHospitalTenant({ hostname: "apollo.telecare.in" });
      expect(tenant.id).toBe("apollo");
      expect(tenant.name).toContain("Apollo");
      expect(tenant.features.enableECommerce).toBe(false); // Telemedicine only
    });

    it("resolves tenant from URL query parameter when present", () => {
      const tenant = resolveActiveHospitalTenant({ queryParamTenant: "apollo", hostname: "localhost" });
      expect(tenant.id).toBe("apollo");
      expect(tenant.name).toContain("Apollo");
    });

    it("falls back to default neutral tenant for localhost or unknown domain", () => {
      const tenant = resolveActiveHospitalTenant({ hostname: "localhost" });
      expect(tenant.id).toBe("default");
      expect(tenant.id).toBe(DEFAULT_HOSPITAL_TENANT.id);

      const unknown = resolveActiveHospitalTenant({ hostname: "random-health.org" });
      expect(unknown.id).toBe("default");
      expect(unknown.id).toBe(DEFAULT_HOSPITAL_TENANT.id);
    });
  });

  describe("Option B: Auth / JWT Token Context Resolution", () => {
    it("resolves active hospital when user is authorized for that hospital", () => {
      const tenant = resolveActiveHospitalTenant({
        hostname: "anydomain.com",
        userActiveHospitalId: "apollo",
        userAuthorizedHospitals: ["agastya", "apollo"],
      });
      expect(tenant.id).toBe("apollo");
    });

    it("ignores requested hospital if user is NOT authorized for it", () => {
      const tenant = resolveActiveHospitalTenant({
        hostname: "anydomain.com",
        userActiveHospitalId: "apollo",
        userAuthorizedHospitals: ["agastya"], // Only authorized for agastya
      });
      // Falls back to domain / default
      expect(tenant.id).toBe("default");
    });
  });

  describe("Tenant Schema & Branding SSOT", () => {
    it("ensures every hospital has required branding and doctor schema", () => {
      for (const [id, tenant] of Object.entries(HOSPITAL_TENANTS)) {
        expect(tenant.id).toBe(id);
        expect(tenant.branding.primaryColor).toMatch(/^#[0-9a-fA-F]{6}$/);
        expect(tenant.doctor.name).toBeDefined();
        expect(tenant.contact.phone).toBeDefined();
        expect(tenant.contact.address.city).toBeDefined();
        expect(typeof tenant.features.enableVoiceStudio).toBe("boolean");
      }
    });

    it("retrieves tenant by ID with safe fallback", () => {
      expect(getHospitalTenantById("apollo").id).toBe("apollo");
      expect(getHospitalTenantById("agastya").id).toBe("agastya");
      expect(getHospitalTenantById("non-existent-id").id).toBe("default");
      expect(getHospitalTenantById(null).id).toBe("default");
    });
  });
});

