import React from "react";
import { useAuth, useNavigation } from "../store";
import { useTenant } from "../../core/tenancy/branding/ThemeProvider";
import {
  THEME_COLORS,
  THEME_SHADOWS,
  PHASE_CONFIG,
  PATIENT_NAV_ITEMS,
  ADMIN_NAV_ITEMS,
} from "../../core/config";

const BottomNav: React.FC = () => {
  const { authUser } = useAuth();
  const { activePage, adminTab, navigateTo, setAdminTab } = useNavigation();
  const { tenant } = useTenant();

  // Hide mobile bottom nav completely on Super Admin console
  if (activePage === "super-admin-dashboard" || authUser?.role === "super_admin") {
    return null;
  }

  if (authUser?.role === "staff") {
    return (
      <nav className="fixed bottom-0 left-0 right-0 z-[60] border-t border-stone-200 bg-white p-2 md:hidden" aria-label="Mobile staff navigation">
        <button type="button" className="touch-target w-full text-sm font-bold text-emerald-900"
          aria-current={activePage === "admin-dashboard" ? "page" : undefined}
          onClick={() => { setAdminTab("inventory"); if (activePage !== "admin-dashboard") navigateTo("admin-dashboard"); }}>
          Staff Workspace
        </button>
      </nav>
    );
  }

  const isAdmin = authUser?.role === "admin" || activePage === "admin-dashboard";
  const navItems = isAdmin
    ? ADMIN_NAV_ITEMS.map((item) => ({
        ...item,
        isActive: activePage === "admin-dashboard" && item.tabs.includes(adminTab),
        onSelect: () => {
          setAdminTab(item.id);
          if (activePage !== "admin-dashboard") navigateTo("admin-dashboard");
        },
      }))
    : PATIENT_NAV_ITEMS.filter((item) => {
        if (item.id === "visit-summary" && !authUser) return false;
        if (item.id === "google-reviews" && !tenant.features.enableGoogleReviews) return false;
        if (item.id === "order-medicine" && (!PHASE_CONFIG.ENABLE_MEDICINE_ORDERING || !tenant.features.enableECommerce)) return false;
        return true;
      }).map((item) => ({
        ...item,
        isActive: activePage === item.id,
        onSelect: () => navigateTo(item.id),
      }));

  return (
    <nav
      className="fixed bottom-0 left-0 right-0 z-[60] md:hidden"
      aria-label="Mobile bottom navigation"
      role="navigation"
      style={{
        paddingBottom: "env(safe-area-inset-bottom)",
        background: THEME_COLORS.WHITE_ALPHA_92,
        backdropFilter: "blur(20px) saturate(180%)",
        WebkitBackdropFilter: "blur(20px) saturate(180%)",
        borderTop: `1px solid ${THEME_COLORS.SAGE_ALPHA_10}`,
        boxShadow: THEME_SHADOWS.BOTTOM_NAV,
      }}
    >
      <ul className="flex items-center justify-around overflow-x-auto px-2 py-2" role="list">
        {navItems.map(({ id, shortLabel, emoji, ariaLabel, isActive, onSelect }) => {
          return (
            <li key={id} role="listitem" className="min-w-[44px] flex-1">
              <button
                id={`bottom-nav-${id}`}
                onClick={onSelect}
                className="touch-target w-full flex-col gap-1 rounded-xl transition-all duration-200 active:scale-95"
                style={{
                  color:      isActive ? THEME_COLORS.SAGE_900 : THEME_COLORS.STONE_400,
                  background: isActive ? THEME_COLORS.SAGE_ALPHA_08 : "transparent",
                }}
                aria-label={ariaLabel}
                aria-current={isActive ? "page" : undefined}
              >
                <span
                  aria-hidden="true"
                  className="text-lg transition-transform duration-200"
                  style={{ display: "block", transform: isActive ? "translateY(-1px)" : "none" }}
                >
                  {emoji}
                </span>
                <span
                  className="text-[10px] font-semibold leading-none"
                  style={{ color: isActive ? THEME_COLORS.SAGE_900 : THEME_COLORS.STONE_400 }}
                >
                  {shortLabel}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
};

export { BottomNav };
export default BottomNav;
