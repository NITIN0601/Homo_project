import React, { createContext, useContext, useEffect, useState, useMemo, useCallback } from "react";
import type { HospitalTenantConfig, HospitalDoctor, HospitalFeatures, HospitalBranding, HospitalLegal } from "@core/types/tenant";
import { DEFAULT_HOSPITAL_TENANT, HOSPITAL_TENANTS, getHospitalTenantById } from "../../config/tenants";
import { resolveActiveHospitalTenant, setSelectedTenantId } from "../identity/tenantResolver";
import { broadcastSessionEvent } from "../../security/sessionSync";
import { ENV } from "../../config/env";
import { fetchRemoteTenantConfig, fetchRemoteTenantDirectory } from "../configuration/tenantConfigService";
import { resolveTenantFromConfigs } from "../identity/tenantResolver";

const STORAGE_CUSTOM_PREFIX = "hospital_tenant_custom_v1_";

/**
 * Resolves the primary attending doctor dynamically from the tenant's own configuration.
 * Never hardcodes any specific doctor name; if undefined, derives a neutral physician placeholder.
 */
function getTenantDoctor(tenant?: Partial<HospitalTenantConfig> | null): HospitalDoctor {
  if (tenant?.doctor && tenant.doctor.name) {
    return tenant.doctor;
  }
  if (tenant?.doctors && tenant.doctors.length > 0 && tenant.doctors[0]?.name) {
    return tenant.doctors[0];
  }
  return {
    id: `doc-${tenant?.id || "attending"}`,
    name: "Attending Physician",
    title: "Consulting Physician, MD",
    regNo: "",
    experienceYears: 0,
    qualifications: "Medical Physician",
    aboutText: `${tenant?.name || "The healthcare facility"}'s clinical medical team.`,
    specialties: tenant?.specialties || ["General Healthcare"],
    consultationFee: 0,
  };
}

export interface TenantContextValue {
  tenant: HospitalTenantConfig;
  hasSelectedTenant: boolean;
  setTenantId: (tenantId: string) => void;
  updateTenant: (updates: Partial<HospitalTenantConfig>) => void;
  updateTenantFeatures: (features: Partial<HospitalFeatures>) => void;
  updateTenantBranding: (branding: Partial<HospitalBranding>) => void;
  updateTenantLegal: (legal: Partial<HospitalLegal>) => void;
  resetTenantToDefaults: () => void;
  isFeatureEnabled: (featureKey: keyof HospitalFeatures) => boolean;
}

const TenantContext = createContext<TenantContextValue | undefined>(undefined);

function getSavedTenantOverride(base: HospitalTenantConfig): HospitalTenantConfig {
  if (typeof window === "undefined" || !ENV.USE_MOCK_DATA) return base;
  const baseDoctor = getTenantDoctor(base);
  try {
    const raw = localStorage.getItem(`${STORAGE_CUSTOM_PREFIX}${base.id}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      const parsedDoc = parsed.doctor || parsed.doctors?.[0] || {};
      const activeDoctor: HospitalDoctor = { ...baseDoctor, ...parsedDoc };
      const activeDoctors = parsed.doctors && parsed.doctors.length > 0
        ? parsed.doctors
        : (base.doctors && base.doctors.length > 0 ? [{ ...base.doctors[0], ...activeDoctor }, ...base.doctors.slice(1)] : [activeDoctor]);

      return {
        ...base,
        ...parsed,
        doctor: activeDoctor,
        doctors: activeDoctors,
        specialties: parsed.specialties || base.specialties || Array.from(new Set(activeDoctors.flatMap((d: any) => d.specialties || []))),
        contact: {
          ...base.contact,
          ...(parsed.contact || {}),
          address: { ...base.contact?.address, ...(parsed.contact?.address || {}) },
        },
        branding: {
          ...base.branding,
          ...(parsed.branding || {}),
          aboutDocText: activeDoctor.aboutText || parsed.branding?.aboutDocText || base.branding?.aboutDocText,
        },
        features: {
          ...base.features,
          ...(parsed.features ?? {}),
        },
        facilityType: parsed.facilityType || base.facilityType || "hospital",
        legal: {
          ...base.legal,
          ...(parsed.legal || {}),
        },
      };
    }
  } catch {
    // fallback to base
  }
  return {
    ...base,
    doctor: baseDoctor,
  };
}

export const ThemeProvider: React.FC<{
  initialTenantId?: string;
  children: React.ReactNode;
}> = ({ initialTenantId, children }) => {
  const [tenantLoading, setTenantLoading] = useState(
    () => !ENV.USE_MOCK_DATA && Boolean(initialTenantId && !HOSPITAL_TENANTS[initialTenantId.toLowerCase()]),
  );
  const [tenantLoadError, setTenantLoadError] = useState<string | null>(null);
  const [hasSelectedTenant, setHasSelectedTenant] = useState(() => {
    const base = initialTenantId ? getHospitalTenantById(initialTenantId) : resolveActiveHospitalTenant();
    return base !== DEFAULT_HOSPITAL_TENANT;
  });
  const [tenant, setTenant] = useState<HospitalTenantConfig>(() => {
    const base = initialTenantId ? getHospitalTenantById(initialTenantId) : resolveActiveHospitalTenant();
    const guaranteedBase = {
      ...base,
      doctor: getTenantDoctor(base),
    };
    setSelectedTenantId(
      initialTenantId?.toLowerCase() || (ENV.USE_MOCK_DATA ? base.id : undefined),
    );
    return getSavedTenantOverride(guaranteedBase);
  });

  const setTenantId = useCallback((id: string) => {
    const nextBase = HOSPITAL_TENANTS[id.toLowerCase()];
    if (!nextBase) {
      setTenantLoadError(`Tenant '${id}' is not present in the active tenant directory.`);
      return;
    }
    setTenantLoadError(null);
    setHasSelectedTenant(Boolean(HOSPITAL_TENANTS[id.toLowerCase()]) && nextBase !== DEFAULT_HOSPITAL_TENANT);
    setSelectedTenantId(nextBase.id);
    const guaranteedNextBase = {
      ...nextBase,
      doctor: getTenantDoctor(nextBase),
    };
    setTenant(getSavedTenantOverride(guaranteedNextBase));
    broadcastSessionEvent({ type: "TENANT_SWITCH", tenantId: id });
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("hospital_tenant_switched", { detail: { tenantId: id } }));
    }
  }, []);

  const updateTenant = useCallback((updates: Partial<HospitalTenantConfig>) => {
    setTenant((prev) => {
      const baseDoctor = getTenantDoctor(prev);
      const updatedDoctor = updates.doctor
        ? { ...baseDoctor, ...updates.doctor }
        : (updates.doctors?.[0] ? { ...baseDoctor, ...updates.doctors[0] } : baseDoctor);

      const updatedDoctors = updates.doctors
        ? updates.doctors
        : (prev.doctors && prev.doctors.length > 0
            ? [{ ...prev.doctors[0], ...updatedDoctor }, ...prev.doctors.slice(1)]
            : [updatedDoctor]);

      const merged: HospitalTenantConfig = {
        ...prev,
        ...updates,
        doctor: updatedDoctor,
        doctors: updatedDoctors,
        specialties: updates.specialties || prev.specialties || Array.from(new Set(updatedDoctors.flatMap((d) => d.specialties || []))),
        contact: updates.contact
          ? {
              ...prev.contact,
              ...updates.contact,
              address: { ...prev.contact.address, ...(updates.contact.address || {}) },
            }
          : prev.contact,
        branding: updates.branding
          ? {
              ...prev.branding,
              ...updates.branding,
              aboutDocText: updatedDoctor.aboutText || updates.branding.aboutDocText || prev.branding.aboutDocText,
            }
          : {
              ...prev.branding,
              aboutDocText: updatedDoctor.aboutText || prev.branding.aboutDocText,
            },
        features: updates.features ? { ...prev.features, ...updates.features } : prev.features,
        facilityType: updates.facilityType !== undefined ? updates.facilityType : prev.facilityType,
        legal: updates.legal
          ? { ...prev.legal, ...updates.legal }
          : prev.legal,
      };
      if (ENV.USE_MOCK_DATA && typeof window !== "undefined") {
        try {
          localStorage.setItem(`${STORAGE_CUSTOM_PREFIX}${merged.id}`, JSON.stringify(merged));
          window.dispatchEvent(new Event("tenant_features_changed"));
        } catch {}
      }
      if (!ENV.USE_MOCK_DATA) {
        HOSPITAL_TENANTS[merged.id.toLowerCase()] = merged;
      }
      return merged;
    });
  }, []);

  const updateTenantFeatures = useCallback((features: Partial<HospitalFeatures>) => {
    updateTenant({ features: { ...tenant.features, ...features } });
  }, [tenant.features, updateTenant]);

  const updateTenantBranding = useCallback((branding: Partial<HospitalBranding>) => {
    updateTenant({ branding: { ...tenant.branding, ...branding } });
  }, [tenant.branding, updateTenant]);

  const updateTenantLegal = useCallback((legal: Partial<HospitalLegal>) => {
    updateTenant({ legal: { ...tenant.legal, ...legal } });
  }, [tenant.legal, updateTenant]);

  const resetTenantToDefaults = useCallback(() => {
    if (typeof window !== "undefined") {
      try {
        localStorage.removeItem(`${STORAGE_CUSTOM_PREFIX}${tenant.id}`);
        window.dispatchEvent(new Event("tenant_features_changed"));
      } catch {}
    }
    const cleanBase = getHospitalTenantById(tenant.id);
    setTenant(cleanBase);
  }, [tenant.id]);

  useEffect(() => {
    if (ENV.USE_MOCK_DATA || typeof window === "undefined") return;
    const preloadedTenant = initialTenantId
      ? HOSPITAL_TENANTS[initialTenantId.toLowerCase()]
      : undefined;
    if (preloadedTenant) {
      setTenant({ ...preloadedTenant, doctor: getTenantDoctor(preloadedTenant) });
      setSelectedTenantId(preloadedTenant.id);
      setHasSelectedTenant(true);
      setTenantLoading(false);
      setTenantLoadError(null);
      return;
    }

    let active = true;
    if (initialTenantId) setTenantLoading(true);
    setTenantLoadError(null);
    const tenantRequest = initialTenantId
      ? fetchRemoteTenantConfig(initialTenantId).then((tenant) => [tenant])
      : fetchRemoteTenantDirectory();
    tenantRequest
      .then((tenants) => {
        if (!active) return;
        tenants.forEach((item) => {
          HOSPITAL_TENANTS[item.id.toLowerCase()] = item;
        });
        const selected = initialTenantId
          ? tenants.find((item) =>
              item.id.toLowerCase() === initialTenantId.toLowerCase() ||
              item.slug.toLowerCase() === initialTenantId.toLowerCase(),
            )
          : resolveTenantFromConfigs(tenants, { hostname: window.location.hostname });
        if (!selected) {
          if (initialTenantId) {
            throw new Error("No active clinic is configured for this website address.");
          }
          setHasSelectedTenant(false);
          setTenantLoadError(null);
          setSelectedTenantId(undefined);
          return;
        }
        const guaranteedTenant = { ...selected, doctor: getTenantDoctor(selected) };
        setTenant(guaranteedTenant);
        setSelectedTenantId(selected.id);
        setHasSelectedTenant(true);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setTenantLoadError(
          error instanceof Error ? error.message : "Could not load this clinic's configuration.",
        );
      })
      .finally(() => {
        if (active) setTenantLoading(false);
      });

    return () => {
      active = false;
    };
  }, [initialTenantId]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!ENV.USE_MOCK_DATA) {
      const handleRegistryUpdate = (event: Event) => {
        const id = (event as CustomEvent<{ tenantId: string }>).detail?.tenantId;
        if (!id) return;
        setTenant((current) => current.id.toLowerCase() === id.toLowerCase()
          ? getSavedTenantOverride(getHospitalTenantById(current.id))
          : current);
      };
      window.addEventListener("tenant_registry_updated", handleRegistryUpdate);
      return () => window.removeEventListener("tenant_registry_updated", handleRegistryUpdate);
    }
    const handleSync = () => setTenant((current) => getSavedTenantOverride(getHospitalTenantById(current.id)));
    window.addEventListener("storage", handleSync);
    window.addEventListener("tenant_features_changed", handleSync);
    window.addEventListener("tenant_registry_updated", handleSync);
    return () => {
      window.removeEventListener("storage", handleSync);
      window.removeEventListener("tenant_features_changed", handleSync);
      window.removeEventListener("tenant_registry_updated", handleSync);
    };
  }, []);

  const isFeatureEnabled = useCallback((featureKey: keyof HospitalFeatures): boolean => {
    return Boolean(tenant.features[featureKey]);
  }, [tenant.features]);

  // Inject CSS custom properties and document title whenever tenant changes
  useEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;

    root.style.setProperty("--brand-primary", tenant.branding.primaryColor);
    root.style.setProperty("--brand-primary-dark", tenant.branding.primaryDarkColor);
    root.style.setProperty("--brand-accent", tenant.branding.accentColor);
    root.style.setProperty("--radius-card", tenant.branding.cardRadius);
    root.style.setProperty("--radius-button", tenant.branding.buttonRadius);
    root.style.setProperty("--font-sans", tenant.branding.fontSans);

    // Dynamic brand document title
    document.title = hasSelectedTenant ? `${tenant.name} — ${tenant.tagline}` : "Healthcare Partner Platform";
  }, [tenant, hasSelectedTenant]);

  const value = useMemo(
    () => ({
      tenant,
      hasSelectedTenant,
      setTenantId,
      updateTenant,
      updateTenantFeatures,
      updateTenantBranding,
      updateTenantLegal,
      resetTenantToDefaults,
      isFeatureEnabled,
    }),
    [tenant, hasSelectedTenant, setTenantId, isFeatureEnabled, updateTenant, updateTenantFeatures, updateTenantBranding, updateTenantLegal, resetTenantToDefaults]
  );

  if (!ENV.USE_MOCK_DATA && initialTenantId && tenantLoading) {
    return (
      <div role="status" className="min-h-screen flex items-center justify-center text-stone-600">
        Loading clinic configuration…
      </div>
    );
  }
  if (!ENV.USE_MOCK_DATA && tenantLoadError) {
    return (
      <div role="alert" className="min-h-screen flex items-center justify-center p-6 text-center text-rose-800">
        Unable to load this clinic. {tenantLoadError}
      </div>
    );
  }
  return <TenantContext.Provider value={value}>{children}</TenantContext.Provider>;
};

export function useTenant(): TenantContextValue {
  const ctx = useContext(TenantContext);
  if (!ctx) {
    return {
      tenant: DEFAULT_HOSPITAL_TENANT,
      hasSelectedTenant: false,
      setTenantId: () => {},
      updateTenant: () => {},
      updateTenantFeatures: () => {},
      updateTenantBranding: () => {},
      updateTenantLegal: () => {},
      resetTenantToDefaults: () => {},
      isFeatureEnabled: () => true,
    };
  }
  return ctx;
}

export default ThemeProvider;
