import React, { useState, useMemo, useEffect, useCallback, useRef } from "react";
import { useAuth, useNavigation, useRequireRole } from "@app/store";
import { useTenant } from "@core/tenancy";
import {
  getAllHospitalTenants,
  registerHospitalTenant,
  updateHospitalTenantInRegistry,
  deleteHospitalTenantFromRegistry,
} from "../../../core/config/tenants";
import type { HospitalTenantConfig, HospitalDoctor, HospitalFeatures, AdminCustomizationPolicy } from "@core/types/tenant";
import { USE_MOCK_DATA } from "../../../core/config";
import { useToast } from "@shared/ui";
import { Button } from "../../../shared/ui";
import { DashboardErrorBoundary } from "../../../app/error";
import { api } from "@app/api/apiServiceFacade";
import {
  PlatformStatsBar,
  HospitalCard,
  ManageFeaturesModal,
  OnboardHospitalModal,
  UpdateDoctorModal,
  OnboardSuccessDialog,
  type OnboardSuccessResult,
} from "..";

export const SuperAdminDashboard: React.FC = () => {
  // Enforce Super Admin RBAC boundary
  useRequireRole("super_admin");

  const { authUser } = useAuth();
  const { navigateTo } = useNavigation();
  const { tenant, setTenantId, updateTenant } = useTenant();
  const toast = useToast();
  const { error: showError } = toast;

  const [tenantsList, setTenantsList] = useState<HospitalTenantConfig[]>(() => USE_MOCK_DATA ? getAllHospitalTenants() : []);
  const [loadingTenants, setLoadingTenants] = useState(!USE_MOCK_DATA);
  const [tenantLoadError, setTenantLoadError] = useState<string | null>(null);
  const [dataMode, setDataMode] = useState<"frontend-mock" | "backend-mock" | "backend" | "loading" | "unknown">(
    USE_MOCK_DATA ? "frontend-mock" : "loading"
  );
  const [previewTenantId, setPreviewTenantId] = useState<string | null>(null);
  const [isOnboardingModalOpen, setIsOnboardingModalOpen] = useState(false);
  const [editingHospital, setEditingHospital] = useState<HospitalTenantConfig | null>(null);
  const [editingDoctorHospital, setEditingDoctorHospital] = useState<HospitalTenantConfig | null>(null);
  const [managingTenant, setManagingTenant] = useState<HospitalTenantConfig | null>(null);
  const [onboardedResult, setOnboardedResult] = useState<OnboardSuccessResult | null>(null);
  const featureRequest = useRef(0);

  useEffect(() => {
    if (USE_MOCK_DATA) return;
    let active = true;
    api.platform.getEnvironmentStatus().then((status) => {
      if (active) setDataMode(typeof status.use_mock_data !== "boolean" ? "unknown" : status.use_mock_data ? "backend-mock" : "backend");
    }).catch(() => {
      if (active) setDataMode("unknown");
    });
    return () => { active = false; };
  }, []);

  // Sync with tenant registry events across browser tabs/components
  const refreshTenants = useCallback(() => {
    setTenantsList(getAllHospitalTenants());
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || !USE_MOCK_DATA) return;
    window.addEventListener("tenant_registry_updated", refreshTenants);
    window.addEventListener("storage", refreshTenants);
    return () => {
      window.removeEventListener("tenant_registry_updated", refreshTenants);
      window.removeEventListener("storage", refreshTenants);
    };
  }, [refreshTenants]);

  // Synchronize server-registered hospitals into frontend registry on initial mount
  useEffect(() => {
    if (USE_MOCK_DATA) return;
    let mounted = true;
    api.platform
      .listHospitals()
      .then((hospitals) => {
        if (!mounted) return;
        hospitals.forEach(registerHospitalTenant);
        setTenantsList(hospitals);
      })
      .catch((error: unknown) => {
        if (mounted) {
          const message = error instanceof Error ? error.message : "Could not load partners.";
          setTenantLoadError(message);
          showError(message);
        }
      })
      .finally(() => {
        if (mounted) setLoadingTenants(false);
      });
    return () => {
      mounted = false;
    };
  }, [showError]);

  const handleDeleteHospital = async (targetTenant: HospitalTenantConfig) => {
    if (targetTenant.id === "default") {
      toast.error("The default hospital facility cannot be deleted.");
      return;
    }
    const confirmed = window.confirm(
      `Are you sure you want to deactivate '${targetTenant.name}'? Existing patient records will be archived.`
    );
    if (!confirmed) return;

    if (!USE_MOCK_DATA) {
      try {
        await api.platform.deleteHospital(targetTenant.id);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Could not deactivate the hospital.");
        return;
      }
    }

    deleteHospitalTenantFromRegistry(targetTenant.id);
    setTenantsList((prev) => prev.filter((t) => t.id !== targetTenant.id));
    if (previewTenantId === targetTenant.id) setPreviewTenantId(null);
    if (tenant.id === targetTenant.id) {
      setTenantId("default");
    }
    toast.success(`Hospital '${targetTenant.name}' has been deactivated.`);
  };

  const handleSwitchTenant = (targetTenant: HospitalTenantConfig) => {
    setTenantId(targetTenant.id);
    setPreviewTenantId(targetTenant.id);
    toast.success(`Active hospital switched to ${targetTenant.name}`);
  };

  const handlePreviewAsPatient = (targetTenant: HospitalTenantConfig) => {
    setTenantId(targetTenant.id);
    setPreviewTenantId(targetTenant.id);
    navigateTo("home");
  };

  const handlePreviewAsDoctor = (targetTenant: HospitalTenantConfig) => {
    setTenantId(targetTenant.id);
    setPreviewTenantId(targetTenant.id);
    navigateTo("admin-dashboard");
  };

  const handleOpenFeatures = async (target: HospitalTenantConfig) => {
    const request = ++featureRequest.current;
    try {
      const current = USE_MOCK_DATA ? target : await api.platform.getHospital(target.id);
      if (request !== featureRequest.current) return;
      if (!current.features || typeof current.features !== "object") {
        throw new Error(`Feature settings are missing for '${target.name}'.`);
      }
      setManagingTenant(current);
    } catch (error) {
      if (request === featureRequest.current) {
        toast.error(error instanceof Error ? error.message : "Could not load feature settings.");
      }
    }
  };

  const handleSaveFeatures = async (updatedFeatures: HospitalFeatures, policy: AdminCustomizationPolicy) => {
    if (!managingTenant) return;

    const changedFeatures: Partial<HospitalFeatures> = {};
    for (const key of Object.keys(updatedFeatures) as (keyof HospitalFeatures)[]) {
      if (updatedFeatures[key] !== (managingTenant.featureLimits?.[key] ?? managingTenant.features[key])) {
        changedFeatures[key] = updatedFeatures[key];
      }
    }
    const saved = !USE_MOCK_DATA
      ? await api.platform.updateHospitalFeatures(managingTenant.id, changedFeatures, policy)
      : { features: changedFeatures, adminCustomization: policy };

    const updatedTenant: HospitalTenantConfig = {
      ...managingTenant,
      features: { ...managingTenant.features, ...saved.features },
      featureLimits: updatedFeatures,
      adminCustomization: saved.adminCustomization ?? policy,
    };

    updateHospitalTenantInRegistry(updatedTenant);
    setTenantsList((prev) => prev.map((t) => (t.id === managingTenant.id ? updatedTenant : t)));

    if (tenant.id === managingTenant.id) {
      updateTenant(updatedTenant);
    }

    toast.success(`Layout & functionality permissions updated for '${managingTenant.name}'!`);
    setManagingTenant(null);
  };

  const handleSaveHospitalEdit = async (
    updatedTenant: HospitalTenantConfig,
    doctorConfig: HospitalDoctor,
    featuresConfig: HospitalFeatures
  ) => {
    if (!USE_MOCK_DATA) {
      const { id, ...updates } = updatedTenant;
      await api.platform.updateHospital(id, {
          ...updates,
          features: featuresConfig,
          featureLimits: featuresConfig,
          doctor: doctorConfig,
      });
    }

    updateHospitalTenantInRegistry(updatedTenant);
    setTenantsList((prev) => prev.map((t) => t.id === updatedTenant.id ? updatedTenant : t));
    if (tenant.id === updatedTenant.id) {
      updateTenant(updatedTenant);
    }
    setEditingHospital(null);
    toast.success(`Hospital '${updatedTenant.name}' details updated successfully!`);
  };

  const handleSaveDoctorEdit = async (
    hospitalId: string,
    doctorId: string,
    updatedDoctor: HospitalDoctor
  ) => {
    if (!USE_MOCK_DATA) {
      await api.platform.updateDoctor(hospitalId, doctorId, {
        name: updatedDoctor.name,
        title: updatedDoctor.title,
        regNo: updatedDoctor.regNo,
        qualifications: updatedDoctor.qualifications,
        experienceYears: updatedDoctor.experienceYears,
        consultationFee: updatedDoctor.consultationFee,
        email: updatedDoctor.email,
        phone: updatedDoctor.phone,
        specialties: updatedDoctor.specialties,
        aboutText: updatedDoctor.aboutText,
        sharingPreferences: updatedDoctor.sharingPreferences,
        availability: updatedDoctor.availability,
        calendarId: updatedDoctor.calendarId,
      });
    }

    const existing = tenantsList.find((h) => h.id === hospitalId);
    if (existing) {
      const isLead =
        !existing.doctor?.id ||
        existing.doctor.id === doctorId ||
        existing.doctor.email === updatedDoctor.email;

      const updatedTenant: HospitalTenantConfig = {
        ...existing,
        doctor: isLead ? updatedDoctor : existing.doctor,
        doctors: existing.doctors && existing.doctors.length > 0
          ? existing.doctors.map((d) =>
              d.id === doctorId || d.email === updatedDoctor.email ? updatedDoctor : d
            )
          : [updatedDoctor],
      };

      updateHospitalTenantInRegistry(updatedTenant);
      setTenantsList((prev) => prev.map((t) => t.id === hospitalId ? updatedTenant : t));
      if (tenant.id === hospitalId) {
        setTenantId(hospitalId);
      }
    }
    setEditingDoctorHospital(null);
    toast.success(`Doctor '${updatedDoctor.name}' profile updated successfully!`);
  };

  const handleOnboardHospital = async (
    newTenant: HospitalTenantConfig,
    doctorConfig: HospitalDoctor,
    featuresConfig: HospitalFeatures
  ) => {
    let inviteUrl = USE_MOCK_DATA ? `${window.location.origin}/join?token=inv_${newTenant.id}_doc` : "";
    let emailDelivery: { status?: string } | undefined = USE_MOCK_DATA ? { status: "simulated" } : undefined;
    let provisionedDoctor = doctorConfig;

    if (!USE_MOCK_DATA) {
      const onboardPayload = {
        id: newTenant.id,
        name: newTenant.name,
        short_name: newTenant.shortName,
        facility_type: newTenant.facilityType || "hospital",
        tagline: newTenant.tagline,
        domain: newTenant.domain || "",
        phone: newTenant.contact.phone,
        email: newTenant.contact.email,
        google_review_url: newTenant.contact.googleReviewUrl || "",
        google_place_id: newTenant.contact.googlePlaceId || "",
        street: newTenant.contact.address.street,
        city: newTenant.contact.address.city,
        state: newTenant.contact.address.state,
        country: newTenant.contact.address.country,
        holidayCalendar: newTenant.holidayCalendar,
        pincode: newTenant.contact.address.pincode,
        currencyOverride: newTenant.currencyOverride,
        timezone: newTenant.hours?.timezone,
        morning_hours: newTenant.hours?.morningDisplay,
        evening_hours: newTenant.hours?.eveningDisplay,
        available_days: newTenant.hours?.availableDays,
        sunday_policy: newTenant.hours?.sundayPolicy,
        primary_color: newTenant.branding.primaryColor,
        accent_color: newTenant.branding.accentColor,
        logo_url: newTenant.branding.logoUrl || "/generic-hospital-logo.svg",
        banner_url: newTenant.branding.bannerUrl || "/assets/banner.jpg",
        about_hospital_text: newTenant.branding.aboutHospitalText,
        legal: newTenant.legal,
        terms_conditions_text: newTenant.legal?.termsConditionsText,
        privacy_policy_text: newTenant.legal?.privacyPolicyText,
        emergency_notice: newTenant.legal?.emergencyNotice,
        features: featuresConfig,
        admin_customization: newTenant.adminCustomization,
        doctor_name: doctorConfig.name,
        doctor_title: doctorConfig.title,
        doctor_email: doctorConfig.email || newTenant.contact.email,
        doctor_phone: doctorConfig.phone || newTenant.contact.phone,
        doctor_qualifications: doctorConfig.qualifications,
        doctor_reg_no: doctorConfig.regNo,
        doctor_experience_years: doctorConfig.experienceYears,
        doctor_specialties: doctorConfig.specialties,
        doctor_bio: doctorConfig.aboutText,
        doctor_consultation_fee: doctorConfig.consultationFee,
      };

      const res = await api.platform.onboardHospital(onboardPayload);
      inviteUrl = res.invite_url || "";
      emailDelivery = res.email_delivery || undefined;
      if (typeof res.doctor?.id === "string") {
        provisionedDoctor = { ...doctorConfig, id: res.doctor.id };
      }
    }

    const savedTenant = { ...newTenant, doctor: provisionedDoctor, doctors: [provisionedDoctor] };
    registerHospitalTenant(savedTenant);
    setTenantsList((prev) => [...prev, savedTenant]);
    setIsOnboardingModalOpen(false);

    setOnboardedResult({
      hospital: savedTenant,
      doctor: provisionedDoctor,
      inviteUrl,
      emailDelivery,
    });

    toast.success(USE_MOCK_DATA
      ? `Hospital '${newTenant.name}' onboarding was submitted. Check the invitation delivery status.`
      : `Hospital '${newTenant.name}' profile saved. Separate deployment is not provisioned.`);
  };

  const existingSlugs = useMemo(() => {
    return tenantsList.map((t) => t.id.toLowerCase());
  }, [tenantsList]);

  const stats = useMemo(() => {
    const preview = tenantsList.find((item) => item.id === previewTenantId);
    return {
      totalHospitals: tenantsList.length,
      totalDoctors: tenantsList.reduce((acc, t) => acc + (t.doctors?.length || (t.doctor ? 1 : 0)), 0),
      activeTenantName: preview?.name,
      activeTenantId: preview?.id,
      superAdminEmail: authUser?.email || "superadmin@platform.ehr",
    };
  }, [tenantsList, previewTenantId, authUser]);

  return (
    <DashboardErrorBoundary dashboardName="Super Admin Console">
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-8 animate-fadeIn">
      {/* ── Top Header Banner ──────────────────────────────────────────────── */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 rounded-3xl p-6 sm:p-8 text-white shadow-2xl border border-indigo-500/20 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="space-y-2 max-w-2xl">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/20 border border-indigo-400/30 text-indigo-200 text-xs font-black uppercase tracking-widest">
            <span>⚡</span> Multi-Tenant Platform Controller
          </div>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight leading-tight">
            Super Administrator Console
          </h1>
          <p className="text-slate-300 text-xs sm:text-sm leading-relaxed">
            Configure hospitals, lead doctor profiles, and available functionalities.
          </p>
          <div className="text-xs text-indigo-300 font-mono flex flex-wrap items-center gap-2">
            <span>Signed in as:</span>
            <strong className="text-white">{stats.superAdminEmail}</strong>
            <span className="bg-indigo-600/40 text-indigo-100 text-[10px] font-bold px-2 py-0.5 rounded-full">
              Full Platform Scope
            </span>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <Button
            onClick={() => setIsOnboardingModalOpen(true)}
            variant="primary"
            size="md"
            className="bg-indigo-600 hover:bg-indigo-500 text-white shadow-lg cursor-pointer"
          >
            <span>➕ Onboard New Hospital</span>
          </Button>
        </div>
      </div>

      {/* ── Platform KPI Stats ─────────────────────────────────────────────── */}
      <p role="status" className="text-xs font-semibold text-stone-600">
        {dataMode === "frontend-mock" ? "Frontend mock mode enabled. Use synthetic data only."
          : dataMode === "backend-mock" ? "Backend mock mode enabled. Use synthetic data only."
          : dataMode === "backend" ? "Backend mock mode is disabled."
          : dataMode === "loading" ? "Checking backend data mode..."
          : "Backend data mode could not be verified."}
      </p>
      <PlatformStatsBar stats={stats} />

      <section aria-labelledby="partner-billing-heading" className="rounded-2xl border border-stone-200 bg-white p-4">
        <h2 id="partner-billing-heading" className="text-sm font-extrabold text-stone-900">Partner subscriptions and usage</h2>
        <p className="mt-1 text-xs text-stone-600">Subscription billing and assigned-user counts are not available yet. Enabled module counts are shown on each partner card.</p>
      </section>

      {/* ── Hospital Facilities Roster ──────────────────────────────────────── */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-extrabold text-stone-900">Enrolled Partners</h2>
            <p className="text-xs text-stone-500">
              Select a partner name to manage its services and admin permissions.
            </p>
          </div>
          <span className="text-xs font-bold text-stone-400 font-mono">
            {tenantsList.length} partners registered
          </span>
        </div>

        {loadingTenants ? (
          <p role="status" className="text-sm text-stone-500">Loading partners...</p>
        ) : tenantLoadError ? (
          <p role="alert" className="text-sm text-rose-700">Could not load partners. {tenantLoadError}</p>
        ) : tenantsList.length === 0 ? (
          <p className="text-sm text-stone-500">No partners enrolled yet.</p>
        ) : null}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {tenantsList.map((h) => (
            <HospitalCard
              key={h.id}
              hospital={h}
              isActive={h.id === previewTenantId}
              onSwitch={handleSwitchTenant}
              onEditHospital={(target) => setEditingHospital(target)}
              onEditDoctor={(target) => setEditingDoctorHospital(target)}
              onOpenFeatures={handleOpenFeatures}
              onPreviewPatient={handlePreviewAsPatient}
              onPreviewDoctor={handlePreviewAsDoctor}
              onDeleteHospital={handleDeleteHospital}
            />
          ))}
        </div>
      </div>

      {/* ── Modals & Dialogs (Isolated & Accessible) ────────────────────────── */}
      <ManageFeaturesModal
        isOpen={Boolean(managingTenant)}
        onClose={() => setManagingTenant(null)}
        hospital={managingTenant}
        onSave={handleSaveFeatures}
      />

      <OnboardHospitalModal
        isOpen={isOnboardingModalOpen}
        onClose={() => setIsOnboardingModalOpen(false)}
        existingSlugs={existingSlugs}
        onOnboard={handleOnboardHospital}
      />

      {/* Edit Hospital Details Modal */}
      <OnboardHospitalModal
        isOpen={Boolean(editingHospital)}
        onClose={() => setEditingHospital(null)}
        existingSlugs={existingSlugs}
        initialTenant={editingHospital}
        onOnboard={handleSaveHospitalEdit}
      />

      {/* Edit Doctor Credentials Modal */}
      <UpdateDoctorModal
        isOpen={Boolean(editingDoctorHospital)}
        onClose={() => setEditingDoctorHospital(null)}
        hospital={editingDoctorHospital}
        onSaveDoctor={handleSaveDoctorEdit}
        onCreateDoctor={async (hospitalId, doctor) => {
          await api.platform.createDoctor({ hospital_id: hospitalId, name: doctor.name, title: doctor.title,
            email: doctor.email, phone: doctor.phone, qualifications: doctor.qualifications,
            experience_years: doctor.experienceYears, reg_no: doctor.regNo,
            consultation_fee: doctor.consultationFee, specialties: doctor.specialties,
            availability: doctor.availability, calendar_id: doctor.calendarId });
          const updated = await api.platform.getHospital(hospitalId);
          updateHospitalTenantInRegistry(updated);
          setTenantsList((previous) => previous.map((existing) => existing.id === hospitalId ? updated : existing));
          if (tenant.id === hospitalId) setTenantId(hospitalId);
        }}
      />

      <OnboardSuccessDialog
        result={onboardedResult}
        onClose={() => setOnboardedResult(null)}
        onPreviewHospital={handleSwitchTenant}
      />
    </div>
    </DashboardErrorBoundary>
  );
};

export default SuperAdminDashboard;
