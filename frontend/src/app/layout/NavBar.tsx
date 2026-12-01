import React, { useRef, useMemo } from "react";
import { useAuth, useClinical, useNavigation, useScheduling } from "../store";
import { useTenant } from "../../core/tenancy/branding/ThemeProvider";
import { useHospital } from "../../core/tenancy/context/useHospital";
import { MOCK_ACCOUNTS } from "../../mocks";
import {
  USE_MOCK_DATA,
  THEME_SHADOWS,
  INVENTORY,
} from "../../core/config";
import { getHospitalTimeInfo } from "../../core/timezone";
import type { AdminTab } from "@core/types";
import { NavBrand } from "./NavBrand";
import { NavAdminLinks } from "./NavAdminLinks";
import { NavPatientLinks } from "./NavPatientLinks";
import { NavUserControls } from "./NavUserControls";
import { NavAdminSubBar } from "./NavAdminSubBar";
import type { PrimaryAdminGroup, AdminNavStats } from "./navTypes";

export const NavBar: React.FC<{ isPlatformLanding?: boolean }> = ({ isPlatformLanding = false }) => {
  const { authUser, isAuthModalOpen, openAuthModal } = useAuth();
  const { activePage, adminTab, navigateTo, setAdminTab } = useNavigation();
  const { appointments, blockedDates } = useScheduling();
  const { inventory, visitSummaries } = useClinical();
  const { tenant, setTenantId } = useTenant();
  const hospital = useHospital();

  const avatarRef = useRef<HTMLButtonElement>(null);
  const isSuperAdmin = authUser?.role === "super_admin" || activePage === "super-admin-dashboard";
  const isStaff = authUser?.role === "staff";
  const isAdminPage = !isStaff && (activePage === "admin-dashboard" || (authUser?.role === "admin" && !isSuperAdmin));
  const hospitalTime = useMemo(() => getHospitalTimeInfo(), []);

  const adminStats = useMemo<AdminNavStats>(() => {
    const todayAppts = appointments.filter(a => a.date === "Today" || a.date === hospitalTime.todayYMD).length;
    const registeredPatients = new Set([
      ...Object.keys(visitSummaries),
      ...appointments.map((a) => a.patientId).filter(Boolean),
      ...(USE_MOCK_DATA ? Object.values(MOCK_ACCOUNTS).filter((a) => a.profile.role === "patient").map((a) => a.profile.id) : []),
    ]).size;
    const totalStock = inventory.length;
    const lowStock = inventory.filter(i => i.stockQty <= INVENTORY.LOW_STOCK_THRESHOLD).length;
    const dispatchesCount = 2;
    const blockedDays = blockedDates.length;
    return {
      todayAppts,
      registeredPatients,
      totalStock,
      lowStock,
      dispatchesCount,
      blockedDays,
    };
  }, [appointments, hospitalTime.todayYMD, inventory, blockedDates, visitSummaries]);

  const activePrimaryGroup: PrimaryAdminGroup = useMemo(() => {
    if (adminTab === "customization") return "customization";
    if (adminTab === "appointments" || adminTab === "calendar") return "appointments";
    if (adminTab === "inventory" || adminTab === "dispatches") return "supplies";
    if (adminTab === "patients" || adminTab === "billing") return "patients";
    if (adminTab === "team") return "team";
    return "dashboard";
  }, [adminTab]);

  const handleAdminNav = (tab: AdminTab) => {
    setAdminTab(tab);
    if (activePage !== "admin-dashboard") {
      navigateTo("admin-dashboard");
    }
  };

  const handleBrandClick = () => {
    if (isSuperAdmin) navigateTo("super-admin-dashboard");
    else if (isAdminPage || isStaff) navigateTo("admin-dashboard");
    else navigateTo("home");
  };

  return (
    <header
      id="app-navigation"
      className="sticky top-0 z-[60] bg-white border-b border-stone-200"
      style={{ boxShadow: THEME_SHADOWS.NAV_DROPSHADOW }}
      role="banner"
    >
      <div className="max-w-7xl mx-auto pl-4 pr-16 sm:pl-6 sm:pr-20 py-2 flex flex-wrap items-center min-h-[60px] gap-x-4 gap-y-2">
        {/* Brand */}
        <NavBrand hospital={hospital} onBrandClick={handleBrandClick} isPlatformDashboard={activePage === "super-admin-dashboard"} isPlatformLanding={isPlatformLanding} />

        {/* User Controls, Role Badges, Cart & Profile */}
        <NavUserControls
          authUser={authUser}
          isSuperAdmin={isSuperAdmin}
          isPlatformDashboard={activePage === "super-admin-dashboard" || isPlatformLanding}
          tenant={tenant}
          onSetTenantId={setTenantId}
          onNavigateTo={navigateTo}
          isAuthModalOpen={isAuthModalOpen}
          onOpenAuthModal={openAuthModal}
          avatarRef={avatarRef}
        />
      </div>

      {isStaff && (
        <nav className="hidden md:block border-t border-stone-200 px-6 py-2" aria-label="Staff navigation">
          <button type="button" className="text-sm font-bold text-emerald-900" onClick={() => handleAdminNav("inventory")}>
            Staff Workspace
          </button>
        </nav>
      )}

      {!isStaff && !isAdminPage && (isSuperAdmin || !isPlatformLanding) && (
        <div className="hidden md:block border-t border-stone-200 bg-white">
          <nav className="max-w-7xl mx-auto px-4 sm:px-6 py-1 flex flex-wrap items-center justify-center gap-1.5" aria-label="Main navigation">
            {isSuperAdmin ? (
              <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-stone-700 bg-indigo-50/90 border border-indigo-200/80 px-3.5 py-1 rounded-full shadow-2xs">
                <span className="text-indigo-600">⚡</span>
                <span className="text-indigo-950 font-black tracking-wide uppercase text-[10px]">Platform Controller</span>
                <span className="text-stone-300">|</span>
                <span className="text-stone-500 font-medium text-[11px]">Multi-Tenant Fleet Governance</span>
              </div>
            ) : (
              <NavPatientLinks
                activePage={activePage}
                authUser={authUser}
                onNavigate={navigateTo}
              />
            )}
          </nav>
        </div>
      )}

      {isAdminPage && (
        <div className="hidden md:block border-t border-stone-200 bg-white">
          <nav className="max-w-7xl mx-auto px-4 sm:px-6" aria-label="Main navigation">
            <NavAdminLinks
              activePage={activePage}
              adminTab={adminTab}
              activePrimaryGroup={activePrimaryGroup}
              adminStats={adminStats}
              onAdminNav={handleAdminNav}
            />
          </nav>
        </div>
      )}

      {/* Secondary Sub-Navigation Bar for Doctor Admin */}
      {isAdminPage && activePage === "admin-dashboard" && (
        <NavAdminSubBar
          activePrimaryGroup={activePrimaryGroup}
          adminTab={adminTab}
          adminStats={adminStats}
          tenant={tenant}
          hospitalTime={hospitalTime}
          onAdminNav={handleAdminNav}
        />
      )}
    </header>
  );
};

export default NavBar;
