// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { DemoHeaderBanner } from "../app/layout/DemoHeaderBanner";
import { AppProvider, useAuth, useNavigation } from "../app/store/AppContext";
import { ThemeProvider, useTenant } from "../core/tenancy/branding/ThemeProvider";
import { registerHospitalTenant, deleteHospitalTenantFromRegistry } from "../core/config/tenants";
import { VANILLA_DEFAULT_TENANT } from "../core/config/tenants/default";
import { DEMO_CREDENTIALS } from "../core/config";
import { MOCK_ACCOUNTS } from "../mocks";
import { INITIAL_STATE } from "../app/store/appInitialState";
import { AuthPanel } from "../domains/iam-auth/components/AuthPanel";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("demo partner sign-in", () => {
  it("uses each account's assigned partner instead of the previous partner", async () => {
    for (const id of ["demo-clinic-a", "demo-hospital-b"]) {
      registerHospitalTenant({ ...VANILLA_DEFAULT_TENANT, id, name: id, slug: id });
    }
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const scroll = vi.spyOn(window, "scrollTo").mockImplementation(() => {});

    function State() {
      const { authUser, login } = useAuth();
      const { activePage } = useNavigation();
      const { tenant, setTenantId } = useTenant();
      return (
        <div>
          <output data-testid="state">{authUser?.role}|{activePage}|{tenant.id}</output>
          <button onClick={() => setTenantId("demo-hospital-b")}>Select another demo partner</button>
          <button onClick={() => login({
            ...MOCK_ACCOUNTS[DEMO_CREDENTIALS.ADMIN.email].profile,
            id: "another-admin",
            hospital_id: "demo-hospital-b",
          })}>Sign in as another partner</button>
        </div>
      );
    }

    function click(title: string) {
      const button = container.querySelector<HTMLButtonElement>(`button[title^="${title}"]`);
      if (!button) throw new Error(`Missing demo button: ${title}`);
      act(() => button.click());
    }

    try {
      await act(async () => root.render(
        <ThemeProvider initialTenantId="demo-clinic-a">
          <AppProvider><DemoHeaderBanner /><State /></AppProvider>
        </ThemeProvider>,
      ));
      click("Simulate Login as Super Admin");
      expect(container.querySelector("output")?.textContent).toBe("super_admin|super-admin-dashboard|demo-clinic-a");

      click("Simulate Login as Admin");
      expect(container.querySelector("output")?.textContent).toBe(
        `admin|admin-dashboard|${MOCK_ACCOUNTS[DEMO_CREDENTIALS.ADMIN.email].profile.hospital_id}`,
      );

      act(() => container.querySelector<HTMLButtonElement>("button:not([title])")!.click());
      expect(container.querySelector("output")?.textContent).toBe("admin|admin-dashboard|demo-hospital-b");
      click("Simulate Login as Admin");
      expect(container.querySelector("output")?.textContent).toBe(
        `admin|admin-dashboard|${MOCK_ACCOUNTS[DEMO_CREDENTIALS.ADMIN.email].profile.hospital_id}`,
      );
      act(() => container.querySelector<HTMLButtonElement>("button:not([title])")!.click());
      click("Simulate Login as Patient (John Doe)");
      expect(container.querySelector("output")?.textContent).toBe(
        `patient|home|${MOCK_ACCOUNTS[DEMO_CREDENTIALS.PATIENT.email].profile.hospital_id}`,
      );
      const otherPartner = Array.from(container.querySelectorAll("button"))
        .find((button) => button.textContent === "Sign in as another partner")!;
      act(() => otherPartner.click());
      expect(container.querySelector("output")?.textContent).toBe("admin|admin-dashboard|demo-hospital-b");
    } finally {
      act(() => root.unmount());
      scroll.mockRestore();
      container.remove();
      localStorage.removeItem("ehr_auth_profile");
      sessionStorage.removeItem("ehr_explicit_logout");
      deleteHospitalTenantFromRegistry("demo-clinic-a");
      deleteHospitalTenantFromRegistry("demo-hospital-b");
      window.history.replaceState(null, "", "/");
    }
  });

  it("selects the partner on restoring a demo profile", async () => {
    const assignedId = MOCK_ACCOUNTS[DEMO_CREDENTIALS.ADMIN.email].profile.hospital_id!;
    const previousUser = INITIAL_STATE.authUser;
    INITIAL_STATE.authUser = MOCK_ACCOUNTS[DEMO_CREDENTIALS.ADMIN.email].profile;
    const container = document.createElement("div");
    const root = createRoot(container);
    function State() {
      const { tenant } = useTenant();
      return <output>{tenant.id}</output>;
    }
    try {
      await act(async () => root.render(
        <ThemeProvider initialTenantId="apollo">
          <AppProvider><State /></AppProvider>
        </ThemeProvider>,
      ));
      expect(container.querySelector("output")?.textContent).toBe(assignedId);
    } finally {
      act(() => root.unmount());
      INITIAL_STATE.authUser = previousUser;
    }
  });

  it.each([
    ["superadmin@demo.com", "Admin@12345", "super_admin", "super-admin-dashboard", "apollo", "usr-superadmin-001", false],
    ["admin@agastyahomoeo.com", "Admin@12345", "admin", "admin-dashboard", "agastya", "usr-admin-001", false],
    ["john@agastyahomoeo.com", "Admin@12345", "patient", "home", "agastya", "usr-001", false],
    ["priya@agastyahomoeo.com", "Admin@12345", "patient", "home", "agastya", "usr-002", false],
    ["admin@agastyahomoeo.com", "incorrect-password", "", "home", "apollo", "", true],
  ])("validates credentials for %s", async (email, password, role, page, partner, id, rejected) => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const scroll = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    function State() {
      const { authUser, openAuthModal } = useAuth();
      const { activePage } = useNavigation();
      const { tenant } = useTenant();
      return (
        <>
          <button onClick={openAuthModal}>Open sign-in</button>
          <output>{authUser?.role}|{activePage}|{tenant.id}|{authUser?.id}|{authUser?.email}</output>
        </>
      );
    }
    try {
      await act(async () => root.render(
        <ThemeProvider initialTenantId="apollo">
          <AppProvider><State /><AuthPanel /></AppProvider>
        </ThemeProvider>,
      ));
      act(() => container.querySelector("button")!.click());
      const dialog = document.querySelector('[role="dialog"]')!;
      const emailInput = dialog.querySelector<HTMLInputElement>('input[type="email"]')!;
      const passwordInput = dialog.querySelector<HTMLInputElement>('input[type="password"]')!;
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      act(() => {
        setValue.call(emailInput, email);
        emailInput.dispatchEvent(new Event("input", { bubbles: true }));
        setValue.call(passwordInput, password);
        passwordInput.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => {
        dialog.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        await new Promise((resolve) => setTimeout(resolve, 450));
      });
      expect(container.querySelector("output")?.textContent).toBe(`${role}|${page}|${partner}|${id}|${rejected ? "" : email}`);
      if (rejected) expect(dialog.textContent).toContain("Invalid email or password");
    } finally {
      act(() => root.unmount());
      scroll.mockRestore();
      container.remove();
      localStorage.removeItem("ehr_auth_profile");
      sessionStorage.removeItem("ehr_explicit_logout");
      window.history.replaceState(null, "", "/");
    }
  });
});
