import React, { useEffect, useState } from "react";
import { useTenant } from "@core/tenancy";
import { useAuth } from "@app/store";
import { useToast } from "@shared/ui";
import { getAllHospitalTenants } from "../../../core/config/tenants";
import type { HospitalTenantConfig, AdminPasscode, CustomizationAuditLogEntry } from "@core/types/tenant";
import {
  getCustomerFeedbackStorageKey,
  INITIAL_CUSTOMER_FEEDBACKS,
  isCustomerFeedbackList,
  type CustomerFeedback,
  feedbackService,
} from "@domains/patient-engagement";
import { USE_MOCK_DATA } from "../../../core/config";
import { FeatureToggleGroup } from "../components/FeatureToggleGroup";
import { Button } from "../../../shared/ui";
import { api } from "@app/api/apiServiceFacade";
import { auditService } from "../../../core/observability";

import { PasscodesSection } from "../../iam-auth";
import HospitalProfileSection from "../components/HospitalProfileSection";
import DoctorProfileSection from "../components/DoctorProfileSection";
import BrandingSection from "../components/BrandingSection";
import { FeedbackModerationSection } from "../../patient-engagement";

import { ChangePasscodeModal } from "../../iam-auth";
import { AddPasscodeModal } from "../../iam-auth";
import ConfirmDialogModal from "../../../shared/ui/ConfirmDialogModal";
import { useConfirmDialog } from "../../../shared/hooks/useConfirmDialog";

const PASSCODES_STORAGE_KEY = "ehr_admin_security_passcodes";
const AUDIT_LOG_STORAGE_KEY = "ehr_customization_audit_log";

const DEFAULT_PASSCODES: AdminPasscode[] = (!import.meta.env.PROD && USE_MOCK_DATA) ? [
  {
    id: "pc-master",
    code: "8899",
    label: "Demo Dev Admin Passcode",
    createdAt: "2026-11-01T09:00:00Z",
    createdBy: "Dev Initializer",
  },
] : [];

function readFeedbackForTenant(tenantId: string): CustomerFeedback[] {
  if (USE_MOCK_DATA && typeof window !== "undefined") {
    try {
      const raw = localStorage.getItem(getCustomerFeedbackStorageKey(tenantId));
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (!isCustomerFeedbackList(parsed)) {
          throw new Error("Stored feedback has an invalid format.");
        }
        return parsed;
      }
    } catch (error) {
      console.error("Could not read clinic feedback from this browser.", error);
      return [];
    }
  }
  return USE_MOCK_DATA && tenantId === "agastya" ? INITIAL_CUSTOMER_FEEDBACKS : [];
}

const INITIAL_AUDIT_LOGS: CustomizationAuditLogEntry[] = [
  {
    id: "audit-init-1",
    timestamp: "2026-11-03T09:30:00Z",
    adminName: "Super Admin",
    adminId: "adm-001",
    action: "ADD_PASSCODE",
    details: "Initialized primary administrative security passcode",
  },
];

export const CustomizationTab: React.FC = () => {
  const { tenant, setTenantId, updateTenant, resetTenantToDefaults } = useTenant();
  const { authUser } = useAuth();
  const toast = useToast();

  const isSuperAdmin = authUser?.role === "super_admin";
  const policy = tenant.adminCustomization;
  const assignedToTenant = authUser?.hospital_id?.toLowerCase() === tenant.id.toLowerCase();
  const canCustomize = isSuperAdmin || (assignedToTenant && policy?.enabled === true);
  const canEditSection = (section: "hospital" | "doctor" | "branding") =>
    isSuperAdmin || (canCustomize && policy?.sections.includes(section) === true);
  const editableFeatures = isSuperAdmin
    ? undefined
    : (canCustomize ? (policy?.features || []).filter((key) => (tenant.featureLimits || tenant.features)[key] !== false) : []);
  const currentAdminName = authUser?.name || (isSuperAdmin ? "Super Admin" : "Doctor Admin");
  const currentAdminId = authUser?.id || "adm-001";

  // Local form state initialized from active tenant
  const [formState, setFormState] = useState({ sourceTenant: tenant, value: tenant });
  const formData = formState.sourceTenant === tenant ? formState.value : tenant;
  const setFormData: React.Dispatch<React.SetStateAction<HospitalTenantConfig>> = (action) => {
    setFormState((previous) => {
      const current = previous.sourceTenant === tenant ? previous.value : tenant;
      return {
        sourceTenant: tenant,
        value: typeof action === "function" ? action(current) : action,
      };
    });
  };
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);

  // Security Passcodes
  const [passcodes, setPasscodes] = useState<AdminPasscode[]>(() => {
    if (typeof window !== "undefined") {
      try {
        const raw = localStorage.getItem(PASSCODES_STORAGE_KEY);
        if (raw) return JSON.parse(raw);
      } catch { }
    }
    return DEFAULT_PASSCODES;
  });

  // Audit Logs
  const [auditLogs, setAuditLogs] = useState<CustomizationAuditLogEntry[]>(() => {
    if (typeof window !== "undefined") {
      try {
        const raw = localStorage.getItem(AUDIT_LOG_STORAGE_KEY);
        if (raw) return JSON.parse(raw);
      } catch { }
    }
    return INITIAL_AUDIT_LOGS;
  });

  // Modal States
  const [isChangePasscodeModalOpen, setIsChangePasscodeModalOpen] = useState(false);
  const [isAddPasscodeModalOpen, setIsAddPasscodeModalOpen] = useState(false);

  // Customer Feedback & Google Reviews moderation state
  const [feedbackByTenant, setFeedbackByTenant] = useState<Record<string, CustomerFeedback[]>>(
    () => ({ [tenant.id]: readFeedbackForTenant(tenant.id) }),
  );
  const [feedbackLoading, setFeedbackLoading] = useState(!USE_MOCK_DATA);
  const [feedbackLoadError, setFeedbackLoadError] = useState<string | null>(null);
  const feedbackList = feedbackByTenant[tenant.id] ?? [];

  useEffect(() => {
    if (USE_MOCK_DATA) {
      setFeedbackByTenant((previous) => ({
        ...previous,
        [tenant.id]: previous[tenant.id] ?? readFeedbackForTenant(tenant.id),
      }));
      setFeedbackLoading(false);
      setFeedbackLoadError(null);
      return;
    }

    let active = true;
    setFeedbackLoading(true);
    setFeedbackLoadError(null);
    feedbackService.list(tenant.id)
      .then((records) => {
        if (active) setFeedbackByTenant((previous) => ({ ...previous, [tenant.id]: records }));
      })
      .catch((error: unknown) => {
        if (active) {
          setFeedbackLoadError(error instanceof Error ? error.message : "Feedback could not be loaded.");
        }
      })
      .finally(() => {
        if (active) setFeedbackLoading(false);
      });

    return () => {
      active = false;
    };
  }, [tenant.id]);

  const appendAuditLog = (
    action: CustomizationAuditLogEntry["action"],
    details: string,
    targetKey?: string,
    oldValue?: any,
    newValue?: any
  ) => {
    const entry: CustomizationAuditLogEntry = {
      id: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      adminName: currentAdminName,
      adminId: currentAdminId,
      action,
      targetKey,
      oldValue,
      newValue,
      details,
    };
    setAuditLogs((prev) => {
      const next = [entry, ...prev];
      try {
        localStorage.setItem(AUDIT_LOG_STORAGE_KEY, JSON.stringify(next));
      } catch { }
      return next;
    });
    auditService.logAction("CUSTOMIZATION_CHANGED", {
      actorId: currentAdminId,
      actorRole: "admin",
      details: {
        action,
        targetKey,
        oldValue,
        newValue,
        details,
      },
    });
  };

  const handleSaveAllFeatures = async () => {
    try {
      if (!USE_MOCK_DATA) {
        if (isSuperAdmin) {
          await api.platform.updateHospitalFeatures(formData.id, formData.features);
        } else {
          const changes: Record<string, boolean> = {};
          for (const key of editableFeatures || []) {
            const value = formData.features[key];
            if (value !== undefined) changes[key] = value;
          }
          await api.hospitals.updateFeatures(formData.id, changes);
        }
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save feature settings.");
      return;
    }

    updateTenant({
      features: formData.features,
    });

    appendAuditLog(
      "TOGGLE_FEATURE",
      `"${currentAdminName}" updated feature settings for "${formData.name}".`
    );

    setSaveSuccessMsg("✓ All layout & functionality permissions (Hospital, Doctor, Patient) saved and applied live!");
    setTimeout(() => setSaveSuccessMsg(null), 4000);
  };

  const handleSaveHospitalInfo = async () => {
    const payload = {
      name: formData.name,
      shortName: formData.shortName,
      facilityType: formData.facilityType,
      tagline: formData.tagline,
      contact: formData.contact,
      legal: formData.legal,
    };

    try {
      if (!USE_MOCK_DATA) await api.platform.updateHospitalCustomization(formData.id, payload);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save hospital information.");
      return;
    }

    updateTenant(payload);
    appendAuditLog("UPDATE_PROFILE", `Updated hospital profile details for '${formData.name}'`);
    setSaveSuccessMsg("✓ Hospital Information saved and applied live!");
    setTimeout(() => setSaveSuccessMsg(null), 3500);
  };

  const handleSaveDoctorProfile = async () => {
    const payload = {
      doctor: formData.doctor,
    };

    try {
      if (!USE_MOCK_DATA) await api.platform.updateHospitalCustomization(formData.id, payload);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save the doctor profile.");
      return;
    }

    updateTenant(payload);
    appendAuditLog("UPDATE_PROFILE", `Updated doctor profile for '${formData.doctor.name}'`);
    setSaveSuccessMsg("✓ Attending Physician credentials & profile saved and applied live!");
    setTimeout(() => setSaveSuccessMsg(null), 3500);
  };

  const handleSaveBranding = async () => {
    const payload = {
      branding: formData.branding,
    };

    try {
      if (!USE_MOCK_DATA) await api.platform.updateHospitalCustomization(formData.id, payload);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save branding.");
      return;
    }

    updateTenant(payload);
    appendAuditLog("UPDATE_PROFILE", `Updated branding & colors for '${formData.name}'`);
    setSaveSuccessMsg("✓ Branding, Media, Logo & Banner saved and applied live!");
    setTimeout(() => setSaveSuccessMsg(null), 3500);
  };

  const handlePasscodeChanged = (updatedPasscodes: AdminPasscode[]) => {
    setPasscodes(updatedPasscodes);
    try {
      localStorage.setItem(PASSCODES_STORAGE_KEY, JSON.stringify(updatedPasscodes));
    } catch { }

    appendAuditLog(
      "CHANGE_PASSCODE",
      `Admin "${currentAdminName}" changed master security passcode.`
    );

    setSaveSuccessMsg("✓ Security passcode updated and logged successfully.");
    setTimeout(() => setSaveSuccessMsg(null), 4000);
  };

  const handlePasscodeAdded = (newPasscodeObj: AdminPasscode) => {
    const updatedPasscodes = [...passcodes, newPasscodeObj];
    setPasscodes(updatedPasscodes);
    try {
      localStorage.setItem(PASSCODES_STORAGE_KEY, JSON.stringify(updatedPasscodes));
    } catch { }

    appendAuditLog(
      "ADD_PASSCODE",
      `Admin "${currentAdminName}" created new passcode: "${newPasscodeObj.label}"`
    );

    setSaveSuccessMsg(`✓ Added new passcode "${newPasscodeObj.label}" successfully.`);
    setTimeout(() => setSaveSuccessMsg(null), 4000);
  };

  const { confirm, dialogState } = useConfirmDialog();

  const handleDeletePasscode = async (id: string, label: string) => {
    if (passcodes.length <= 1) {
      toast.error("At least one master security passcode must remain active.");
      return;
    }

    await confirm({
      title: "Delete Security Passcode",
      message: `Are you sure you want to permanently revoke passcode "${label}"? This action is immediate and non-reversible.`,
      confirmLabel: "Delete Passcode",
      variant: "danger",
      onConfirm: () => {
        const updated = passcodes.filter((p) => p.id !== id);
        setPasscodes(updated);
        try {
          localStorage.setItem(PASSCODES_STORAGE_KEY, JSON.stringify(updated));
        } catch { }

        appendAuditLog(
          "DELETE_PASSCODE",
          `Admin "${currentAdminName}" deleted passcode: "${label}"`
        );
        setSaveSuccessMsg(`✓ Deleted passcode "${label}".`);
        setTimeout(() => setSaveSuccessMsg(null), 3500);
      },
    });
  };

  const handleReset = async () => {
    await confirm({
      title: "Reset Hospital Tenant Defaults",
      message: "Are you sure you want to reset this tenant to default hospital settings? All custom branding and feature flags will be reverted to factory defaults.",
      confirmLabel: "Restore Defaults",
      variant: "danger",
      onConfirm: () => {
        resetTenantToDefaults();
        setSaveSuccessMsg("✓ Restored factory hospital default settings.");
        setTimeout(() => setSaveSuccessMsg(null), 3500);
      },
    });
  };

  const persistFeedbackList = (next: CustomerFeedback[]): boolean => {
    if (!USE_MOCK_DATA) return false;
    try {
      localStorage.setItem(getCustomerFeedbackStorageKey(tenant.id), JSON.stringify(next));
    } catch (error) {
      console.error("Could not save clinic feedback in this browser.", error);
      toast.error("Could not save feedback changes in this browser.");
      return false;
    }
    setFeedbackByTenant((previous) => ({ ...previous, [tenant.id]: next }));
    return true;
  };

  const handleFeedbackStatus = async (id: string, status: "approved" | "hidden") => {
    try {
      if (USE_MOCK_DATA) {
        const next = feedbackList.map((feedback) =>
          feedback.id === id ? { ...feedback, status } : feedback,
        );
        if (!persistFeedbackList(next)) return;
      } else {
        const updated = await feedbackService.updateStatus(tenant.id, id, status);
        setFeedbackByTenant((previous) => ({
          ...previous,
          [tenant.id]: (previous[tenant.id] || []).map((feedback) =>
            feedback.id === id ? updated : feedback,
          ),
        }));
      }
      setSaveSuccessMsg(status === "approved" ? "✓ Feedback marked as reviewed." : "✓ Feedback hidden.");
      setTimeout(() => setSaveSuccessMsg(null), 3500);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Feedback could not be updated.");
    }
  };

  const handleApproveFeedback = (id: string) => handleFeedbackStatus(id, "approved");

  const handleHideFeedback = (id: string) => handleFeedbackStatus(id, "hidden");

  const handleDeleteFeedback = async (id: string) => {
    try {
      if (USE_MOCK_DATA) {
        const next = feedbackList.filter((feedback) => feedback.id !== id);
        if (!persistFeedbackList(next)) return;
      } else {
        await feedbackService.delete(tenant.id, id);
        setFeedbackByTenant((previous) => ({
          ...previous,
          [tenant.id]: (previous[tenant.id] || []).filter((feedback) => feedback.id !== id),
        }));
      }
      setSaveSuccessMsg("✓ Feedback permanently deleted.");
      setTimeout(() => setSaveSuccessMsg(null), 3000);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Feedback could not be deleted.");
    }
  };

  return (
    <div className="space-y-6 animate-fadeIn pb-12">
      {/* ── HEADER BANNER ── */}
      <div className="bg-gradient-to-r from-emerald-950 via-stone-900 to-teal-950 text-white rounded-3xl p-6 card-shadow border border-emerald-800/40">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center text-2xl shadow-inner">
              ⚙️
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-xl sm:text-2xl font-black tracking-tight">Hospital &amp; Feature Customization</h2>
                <span className="bg-emerald-500/30 text-emerald-200 border border-emerald-400/50 text-[10px] font-bold px-2.5 py-0.5 rounded-full uppercase">
                  {isSuperAdmin ? "Multi-Tenant Super Admin" : "Doctor & Hospital Admin"}
                </span>
              </div>
              <p className="text-emerald-200/90 text-xs mt-0.5">
                {isSuperAdmin
                  ? "Configure platform feature governance (Hospital, Doctor, Patient), hospital branding, and physician profiles."
                  : "Customize physician credentials, clinical bio, branding, and hospital profile. Feature enablement is governed centrally by Super Admin."}
              </p>
            </div>
          </div>

          {/* Quick Tenant Switcher (Simulates Multi-Hospital Environment) */}
          {USE_MOCK_DATA ? (
          <div className="flex items-center gap-2 bg-stone-900/90 p-2 rounded-2xl border border-stone-700/80">
            <span className="text-xs text-stone-400 font-bold ml-1">Active Hospital:</span>
            <select
              value={tenant.id}
              onChange={(e) => setTenantId(e.target.value)}
              className="bg-stone-800 text-emerald-300 font-bold text-xs py-1.5 px-3 rounded-xl border border-stone-600 focus:outline-none focus:ring-1 focus:ring-emerald-400 cursor-pointer"
            >
              {getAllHospitalTenants().map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.id})
                </option>
              ))}
            </select>
          </div>
          ) : (
            <div className="text-xs text-emerald-200">Active partner: {tenant.name}</div>
          )}
        </div>
      </div>

      {saveSuccessMsg && (
        <div className="p-4 bg-emerald-50 border border-emerald-300 text-emerald-950 font-bold text-sm rounded-2xl flex items-center justify-between shadow-xs animate-fadeIn">
          <div className="flex items-center gap-2">
            <span>🛡️</span>
            <span>{saveSuccessMsg}</span>
          </div>
          <button
            onClick={() => setSaveSuccessMsg(null)}
            className="text-xs text-emerald-800 hover:text-emerald-950 underline font-semibold cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* ── FEATURE GOVERNANCE: SUPER ADMIN ONLY (DOCS DO NOT SEE PATIENT FEATURE CUSTOMIZATION) ── */}
      {(isSuperAdmin || (canCustomize && (editableFeatures?.length || 0) > 0)) ? (
        <div className="bg-white p-5 rounded-3xl border border-stone-200/80 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-100 pb-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xl" aria-hidden="true">🎛️</span>
                <h3 className="text-stone-900 font-extrabold text-base">
                  Feature Governance &amp; Enablement (Super Admin Master Control)
                </h3>
                <span className="bg-indigo-100 text-indigo-900 border border-indigo-300 text-[10px] font-black px-2 py-0.5 rounded-full uppercase">
                  Super Admin
                </span>
              </div>
              <p className="text-stone-500 text-xs mt-0.5">
                Change the features delegated to this administrator. Super-admin-disabled features remain unavailable.
              </p>
            </div>
            <Button
              variant="primary"
              size="sm"
              onClick={handleSaveAllFeatures}
              className="bg-indigo-600 hover:bg-indigo-500 text-white"
            >
              <span>💾</span> Save All Feature Permissions
            </Button>
          </div>

          <FeatureToggleGroup
            features={formData.features}
            onChange={(key, val) => {
              setFormData((prev) => ({
                ...prev,
                features: {
                  ...prev.features,
                  [key]: val,
                },
              }));
            }}
            category="all"
            editableFeatures={editableFeatures}
          />
        </div>
      ) : (
        /* Doctor Notice: Patient features cannot be altered by doctors */
        <div className="p-4 bg-emerald-50/60 border border-emerald-200/80 rounded-2xl flex items-start gap-3">
          <span className="text-2xl" aria-hidden="true">🛡️</span>
          <div className="space-y-1">
            <h4 className="font-bold text-xs text-emerald-950 uppercase tracking-wider">
              Feature Enablement &amp; Patient Portal Governance Policy
            </h4>
            <p className="text-xs text-stone-600 leading-relaxed">
              No feature controls are currently delegated to this administrator.
            </p>
          </div>
        </div>
      )}

      {/* ── 1. DOCTOR PROFILE & BIO ── */}
      {canEditSection("doctor") && <DoctorProfileSection
        formData={formData}
        setFormData={setFormData}
        onSaveDoctorProfile={handleSaveDoctorProfile}
      />}

      {/* ── 2. HOSPITAL IDENTITY ── */}
      {canEditSection("hospital") && <HospitalProfileSection
        formData={formData}
        setFormData={setFormData}
        onSaveHospitalInfo={handleSaveHospitalInfo}
      />}

      {/* ── 3. BRANDING & MEDIA ASSETS ── */}
      {canEditSection("branding") && <BrandingSection
        formData={formData}
        setFormData={setFormData}
        onSaveBranding={handleSaveBranding}
      />}

      {/* ── 4. CUSTOMER FEEDBACK & GOOGLE REVIEWS MODERATION ── */}
      {feedbackLoading ? (
        <p role="status" className="rounded-2xl border border-stone-200 bg-stone-50 p-4 text-sm text-stone-700">
          Loading private feedback…
        </p>
      ) : feedbackLoadError ? (
        <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          {feedbackLoadError}
        </p>
      ) : (
        <FeedbackModerationSection
          feedbackList={feedbackList}
          onApproveFeedback={handleApproveFeedback}
          onHideFeedback={handleHideFeedback}
          onDeleteFeedback={handleDeleteFeedback}
          onResetTenant={handleReset}
        />
      )}

      {/* ── 5. ADMIN SECURITY PASSCODES & AUDIT TRAIL ── */}
      <PasscodesSection
        passcodes={passcodes}
        auditLogs={auditLogs}
        onChangePasscode={() => setIsChangePasscodeModalOpen(true)}
        onAddPasscode={() => setIsAddPasscodeModalOpen(true)}
        onDeletePasscode={handleDeletePasscode}
      />

      {/* ── MODALS ── */}
      <ChangePasscodeModal
        isOpen={isChangePasscodeModalOpen}
        onClose={() => setIsChangePasscodeModalOpen(false)}
        passcodes={passcodes}
        onPasscodeChanged={handlePasscodeChanged}
      />

      <AddPasscodeModal
        isOpen={isAddPasscodeModalOpen}
        onClose={() => setIsAddPasscodeModalOpen(false)}
        passcodes={passcodes}
        currentAdminName={currentAdminName}
        onPasscodeAdded={handlePasscodeAdded}
      />

      {/* ── Confirmation Modal for Destructive Actions ── */}
      <ConfirmDialogModal {...dialogState} />
    </div>
  );
};

export default CustomizationTab;
