// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import type { AdminTab, Page } from "../core/types";

const navigation = vi.hoisted(() => ({
  navigateTo: vi.fn(),
  setAdminTab: vi.fn(),
  activePage: "admin-dashboard" as Page,
  adminTab: "dashboard" as AdminTab,
  role: "admin" as "admin" | "staff" | "patient" | "super_admin",
}));

vi.mock("../app/store", () => ({
  useAuth: () => ({ authUser: { role: navigation.role } }),
  useNavigation: () => navigation,
}));
vi.mock("../core/tenancy/branding/ThemeProvider", () => ({
  useTenant: () => ({ tenant: { features: { enableECommerce: true, enableGoogleReviews: true } } }),
}));
vi.mock("../domains/iam-auth/components/AuthPanel", () => ({ default: () => null }));
vi.mock("../domains/dispensary-pharmacy/components/CartIcon", () => ({ default: () => null }));

import BottomNav from "../app/layout/BottomNav";
import { NavAdminSubBar } from "../app/layout/NavAdminSubBar";
import { useMobileAdminTabScroll } from "../app/admin/useMobileAdminTabScroll";
import { NavUserControls } from "../app/layout/NavUserControls";
import { UserProfileMenu } from "../domains/iam-auth/components/UserProfileMenu";
import { VANILLA_DEFAULT_TENANT } from "../core/config/tenants/default";
import { getUrlForState, parseRouteFromLocation } from "../app/router/routeParser";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

afterEach(() => {
  navigation.activePage = "admin-dashboard";
  navigation.adminTab = "dashboard";
  navigation.role = "admin";
  navigation.navigateTo.mockClear();
  navigation.setAdminTab.mockClear();
  window.history.replaceState(null, "", "/");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("routes the mobile admin appointment button to the admin schedule", () => {
  navigation.navigateTo.mockClear();
  navigation.setAdminTab.mockClear();
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(<BottomNav />));
  act(() => container.querySelector<HTMLButtonElement>("#bottom-nav-appointments")!.click());
  expect(navigation.setAdminTab).toHaveBeenCalledWith("appointments");
  expect(navigation.navigateTo).not.toHaveBeenCalled();
  act(() => root.unmount());
});

it("offers every primary admin section on mobile and routes to its matching tab", () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(<BottomNav />));
  const tabs = ["dashboard", "appointments", "patients", "inventory", "customization", "team"] as const;
  expect(container.querySelectorAll("nav button")).toHaveLength(tabs.length);
  for (const tab of tabs) {
    act(() => container.querySelector<HTMLButtonElement>(`#bottom-nav-${tab}`)!.click());
    expect(navigation.setAdminTab).toHaveBeenLastCalledWith(tab);
  }
  expect(navigation.navigateTo).not.toHaveBeenCalled();
  act(() => root.unmount());
});

it("offers staff only their workspace rather than the admin navigation", () => {
  navigation.role = "staff";
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(<BottomNav />));
  expect(container.querySelectorAll("nav button")).toHaveLength(1);
  expect(container.textContent).toContain("Staff Workspace");
  act(() => container.querySelector("button")!.click());
  expect(navigation.setAdminTab).toHaveBeenCalledWith("inventory");
  act(() => root.unmount());
});

it("navigates to the admin dashboard when a mobile admin button is used from another page", () => {
  navigation.activePage = "home";
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(<BottomNav />));
  act(() => container.querySelector<HTMLButtonElement>("#bottom-nav-appointments")!.click());
  expect(navigation.setAdminTab).toHaveBeenCalledWith("appointments");
  expect(navigation.navigateTo).toHaveBeenCalledWith("admin-dashboard");
  act(() => root.unmount());
});

it.each([true, false])("scrolls changed admin content only on mobile (mobile: %s)", (mobile) => {
  vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: mobile }));
  const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  const header = document.createElement("header");
  header.id = "app-navigation";
  document.body.appendChild(header);
  vi.spyOn(header, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 375, 120));

  const Content = ({ tab }: { tab: AdminTab }) => {
    const ref = useMobileAdminTabScroll(tab);
    return <div ref={ref}>Content</div>;
  };
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(<Content tab="appointments" />));
  expect(scrollTo).not.toHaveBeenCalled();
  vi.spyOn(container.firstElementChild!, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 500, 300, 200));
  act(() => root.render(<Content tab="calendar" />));
  if (mobile) expect(scrollTo).toHaveBeenCalledWith({ top: 372, behavior: "instant" });
  else expect(scrollTo).not.toHaveBeenCalled();
  act(() => root.unmount());
  header.remove();
});

it.each([
  ["dashboard", "dashboard"], ["appointments", "appointments"], ["calendar", "appointments"],
  ["patients", "patients"], ["billing", "patients"], ["inventory", "inventory"],
  ["dispatches", "inventory"], ["customization", "customization"], ["team", "team"],
] as const)("marks %s in the correct mobile admin group", (tab, selected) => {
  navigation.adminTab = tab;
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(<BottomNav />));
  const current = container.querySelectorAll<HTMLButtonElement>('button[aria-current="page"]');
  expect(current).toHaveLength(1);
  expect(current[0].id).toBe(`bottom-nav-${selected}`);
  act(() => root.unmount());
});

it.each([["calendar", "appointments"], ["billing", "patients"], ["dispatches", "inventory"]] as const)(
  "returns from %s to its primary page when the mobile group is clicked",
  (tab, group) => {
    navigation.adminTab = tab;
    const container = document.createElement("div");
    const root = createRoot(container);
    act(() => root.render(<BottomNav />));
    act(() => container.querySelector<HTMLButtonElement>(`#bottom-nav-${group}`)!.click());
    expect(navigation.setAdminTab).toHaveBeenCalledWith(group);
    act(() => root.unmount());
  },
);

it.each([
  ["appointments", "appointments", [
    ["subnav-appointments-roster", "Consultations & Daily Schedule", "appointments"],
    ["subnav-appointments-calendar", "Doctor Availability & OOO / Blocked Days", "calendar"],
  ]],
  ["patients", "patients", [
    ["subnav-patients-all", "Patient Records", "patients"],
    ["subnav-patients-billing", "Invoices & Billing", "billing"],
    ["subnav-patients-appointments", "Consultations", "appointments"],
  ]],
  ["supplies", "inventory", [
    ["subnav-supplies-stock", "Medicine Stock Inventory", "inventory"],
    ["subnav-supplies-dispatches", "PO Dispatches & Logistics Tracking", "dispatches"],
  ]],
  ["dashboard", "dashboard", [
    ["subnav-dashboard-summary", "Practice Summary Hub", "dashboard"],
    ["subnav-dashboard-today-roster", "Today's Roster", "appointments"],
    ["subnav-dashboard-stock-alerts", "Stock Alerts", "inventory"],
    ["subnav-dashboard-logistics", "Logistics", "dispatches"],
  ]],
] as const)("offers all %s sub-navigation options on mobile", (group, tab, options) => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const onAdminNav = vi.fn();
  const adminStats = { todayAppts: 0, registeredPatients: 0, totalStock: 0, lowStock: 0, dispatchesCount: 0, blockedDays: 0 };
  act(() => root.render(
    <NavAdminSubBar activePrimaryGroup={group} adminTab={tab} adminStats={adminStats}
      tenant={VANILLA_DEFAULT_TENANT} onAdminNav={onAdminNav} />,
  ));
  expect(container.firstElementChild?.classList.contains("hidden")).toBe(false);
  for (const [id, label, destination] of options) {
    const button = container.querySelector<HTMLButtonElement>(`#${id}`)!;
    expect(button.classList.contains("hidden")).toBe(false);
    expect(button.textContent).toContain(label);
    act(() => button.click());
    expect(onAdminNav).toHaveBeenLastCalledWith(destination);
  }
  expect(container.querySelectorAll('button[aria-current="page"]')).toHaveLength(1);
  act(() => root.unmount());
});

it.each(["customization", "team"] as const)(
  "hides the empty %s secondary bar on mobile",
  (group) => {
    const container = document.createElement("div");
    const root = createRoot(container);
    const adminStats = { todayAppts: 0, registeredPatients: 0, totalStock: 0, lowStock: 0, dispatchesCount: 0, blockedDays: 0 };
    act(() => root.render(
      <NavAdminSubBar activePrimaryGroup={group} adminTab={group} adminStats={adminStats}
        tenant={VANILLA_DEFAULT_TENANT} onAdminNav={vi.fn()} />,
    ));
    expect(container.firstElementChild?.classList.contains("hidden")).toBe(true);
    expect(container.firstElementChild?.classList.contains("md:block")).toBe(true);
    act(() => root.unmount());
  },
);

it("keeps the patient navigation and hides the platform admin bottom bar", () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  navigation.role = "patient";
  navigation.activePage = "home";
  act(() => root.render(<BottomNav />));
  expect(container.querySelector("#bottom-nav-home")).not.toBeNull();
  expect(container.querySelector("#bottom-nav-team")).toBeNull();
  navigation.role = "super_admin";
  act(() => root.render(<BottomNav />));
  expect(container.querySelector("nav")).toBeNull();
  act(() => root.unmount());
});

it.each([["billing", "/admin/billing"], ["team", "/admin/team"]] as const)(
  "restores the %s admin tab from its URL",
  (tab, path) => {
    expect(getUrlForState("admin-dashboard", tab)).toBe(path);
    window.history.replaceState(null, "", path);
    expect(parseRouteFromLocation()).toEqual({ page: "admin-dashboard", adminTab: tab });
  },
);

it("opens the profile menu for each role and for guests", () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const open = vi.fn();
  for (const role of ["super_admin", "admin", "patient", "staff"] as const) {
    const user = { id: role, name: role, initials: "U", email: "user@example.test", role };
    act(() => root.render(
      <NavUserControls authUser={user} isSuperAdmin={role === "super_admin"} isPlatformDashboard={false}
        tenant={VANILLA_DEFAULT_TENANT} onSetTenantId={vi.fn()} onNavigateTo={vi.fn()}
        isAuthModalOpen={false} onOpenAuthModal={open} avatarRef={{ current: null }} />,
    ));
    act(() => container.querySelector<HTMLButtonElement>("#profile-avatar-btn")!.click());
  }
  act(() => root.render(
    <NavUserControls authUser={null} isSuperAdmin={false} isPlatformDashboard={false}
      tenant={VANILLA_DEFAULT_TENANT} onSetTenantId={vi.fn()} onNavigateTo={vi.fn()}
      isAuthModalOpen={false} onOpenAuthModal={open} avatarRef={{ current: null }} />,
  ));
  act(() => container.querySelector<HTMLButtonElement>('[aria-label="Sign in"]')!.click());
  expect(open).toHaveBeenCalledTimes(5);
  act(() => root.unmount());
});

it("does not offer a demo partner switch to an assigned account", () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const user = { id: "p", name: "Patient", initials: "P", email: "p@example.test", role: "patient" as const, hospital_id: "clinic-a" };
  act(() => root.render(
    <NavUserControls authUser={user} isSuperAdmin={false} isPlatformDashboard={false}
      tenant={{ ...VANILLA_DEFAULT_TENANT, id: "clinic-a", name: "Clinic A" }}
      onSetTenantId={vi.fn()} onNavigateTo={vi.fn()} isAuthModalOpen={false}
      onOpenAuthModal={vi.fn()} avatarRef={{ current: null }} />,
  ));
  expect(container.querySelector('select[aria-label="Active Hospital Facility"]')).toBeNull();
  act(() => root.unmount());
});

it("provides billing and customization in the admin profile menu", () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const setTab = vi.fn();
  const navigate = vi.fn();
  const close = vi.fn();
  act(() => root.render(
    <UserProfileMenu authUser={{ id: "a", name: "Admin", initials: "A", email: "a@example.test", role: "admin" }}
      onLogout={vi.fn()} onNavigate={navigate} onSetAdminTab={setTab} onToggleOrders={vi.fn()} onClose={close} />,
  ));
  for (const [label, tab] of [["Billing", "billing"], ["Customization", "customization"]]) {
    const button = [...container.querySelectorAll("button")].find((item) => item.textContent?.includes(label));
    expect(button).toBeDefined();
    act(() => button!.click());
    expect(setTab).toHaveBeenLastCalledWith(tab);
    expect(navigate).toHaveBeenLastCalledWith("admin-dashboard");
  }
  expect(close).toHaveBeenCalledTimes(2);
  act(() => root.unmount());
});
