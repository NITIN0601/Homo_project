import React from "react";
import type { AuthUser, Page } from "@core/types";
import type { HospitalTenantConfig } from "@core/types/tenant";
import { getAllHospitalTenants } from "../../core/config/tenants";
import { USE_MOCK_DATA, PHASE_CONFIG, THEME_COLORS } from "../../core/config";
import { api } from "@app/api/apiServiceFacade";
import CartIcon from "../../domains/dispensary-pharmacy/components/CartIcon";
import AuthPanel from "../../domains/iam-auth/components/AuthPanel";

interface NavUserControlsProps {
  authUser: AuthUser | null;
  isSuperAdmin: boolean;
  isPlatformDashboard: boolean;
  tenant: HospitalTenantConfig;
  onSetTenantId: (id: string) => void;
  onNavigateTo: (page: Page) => void;
  isAuthModalOpen: boolean;
  onOpenAuthModal: () => void;
  avatarRef: React.RefObject<HTMLButtonElement | null>;
}

export const NavUserControls: React.FC<NavUserControlsProps> = ({
  authUser,
  isSuperAdmin,
  isPlatformDashboard,
  tenant,
  onSetTenantId,
  onNavigateTo,
  isAuthModalOpen,
  onOpenAuthModal,
  avatarRef,
}) => {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 min-w-0 max-w-full">
      {/* Environment Mode Badge */}
      {USE_MOCK_DATA ? (
        <span className="hidden lg:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-900 border border-amber-300">
          <span>🧪</span> Mock Data
        </span>
      ) : (
        <span className="hidden lg:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-900 border border-emerald-300">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" /> Local EHR
        </span>
      )}

      {/* Hospital Tenant Selector (Visible to Super Admin, Hospital Admin, or in Dev/Demo mode) */}
      {!isPlatformDashboard && USE_MOCK_DATA && authUser?.hospital_id && authUser.role !== "super_admin" ? (
        <span className="hidden sm:inline-flex items-center gap-1 bg-stone-100 border border-stone-300 rounded-full px-2 py-1 text-[11px] font-bold text-stone-800">
          🏥 {tenant.shortName || tenant.name}
        </span>
      ) : !isPlatformDashboard && USE_MOCK_DATA && (
        <div className="hidden sm:flex items-center gap-1 bg-stone-100 hover:bg-stone-200/80 border border-stone-300 rounded-full px-2 py-1 text-xs transition-colors">
          <span className="text-xs">🏥</span>
          <select
            value={tenant.id}
            onChange={(e) => onSetTenantId(e.target.value)}
            className="bg-transparent text-stone-800 text-[11px] font-bold outline-none cursor-pointer max-w-[130px] truncate"
            title="Switch Active Hospital Tenant"
            aria-label="Active Hospital Facility"
          >
            {getAllHospitalTenants().map((h) => (
              <option key={h.id} value={h.id} className="text-stone-900 bg-white">
                {h.shortName || h.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Super Admin Privileged Portal Pill */}
      {(isSuperAdmin || USE_MOCK_DATA) && (
        <button
          onClick={() => onNavigateTo("super-admin-dashboard")}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-black shadow-sm transition-all active:scale-95 cursor-pointer border ${
            isSuperAdmin
              ? "text-white bg-gradient-to-r from-indigo-700 via-indigo-600 to-slate-900 hover:opacity-90 border-indigo-400/40"
              : "text-indigo-900 bg-indigo-50 hover:bg-indigo-100 border-indigo-300"
          }`}
          title="Super Administrator Console"
          aria-label="Super Administrator Console"
        >
          <span>⚡</span>
          <span className="hidden sm:inline">Super Admin</span>
        </button>
      )}

      {/* WhatsApp Direct Header Pill */}
      {!isPlatformDashboard && <button
        onClick={() => api.whatsapp.openChat(undefined, authUser)}
        style={{ background: THEME_COLORS.WHATSAPP_GREEN }}
        className="flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-extrabold text-white hover:opacity-90 shadow-xs transition-all active:scale-95 cursor-pointer"
        title={`Chat with ${tenant.shortName || tenant.name} on WhatsApp`}
        aria-label="Connect on WhatsApp"
      >
        <span>📱</span>
        <span className="hidden sm:inline">WhatsApp</span>
      </button>}

      {/* Cart Icon — Phase 2 feature */}
      {PHASE_CONFIG.ENABLE_CART && tenant.features?.enableECommerce && <CartIcon />}

      <div className="absolute top-2 right-4 sm:right-6">
        <button
          ref={avatarRef}
          id="profile-avatar-btn"
          onClick={onOpenAuthModal}
          className="touch-target text-emerald-900 bg-stone-100 hover:bg-stone-200 border border-stone-300 focus-visible:ring-2 focus-visible:ring-sage-500 focus-visible:outline-none rounded-xl"
          aria-label={authUser ? `${authUser.name} — open profile` : "Sign in"}
          aria-expanded={isAuthModalOpen}
          aria-haspopup="dialog"
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </button>

        <AuthPanel />
      </div>
    </div>
  );
};
