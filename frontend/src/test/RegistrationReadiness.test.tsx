// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ login: vi.fn() }));

vi.mock("../core/config", async (importOriginal) => {
  const original = await importOriginal<typeof import("../core/config")>();
  return { ...original, USE_MOCK_DATA: false };
});
vi.mock("@app/store", () => ({
  useAuth: () => ({
    authUser: null,
    isAuthModalOpen: true,
    login: mocks.login,
    logout: vi.fn(),
    closeAuthModal: vi.fn(),
  }),
  useNavigation: () => ({
    navigateTo: vi.fn(),
    setAdminTab: vi.fn(),
  }),
  useCart: () => ({
    toggleOrdersModal: vi.fn(),
  }),
}));
vi.mock("@core/tenancy", () => ({ useTenant: () => ({ tenant: { id: "clinic-a" } }) }));

import { AuthPanel } from "../domains/iam-auth/components/AuthPanel";
import { api } from "@app/api/apiServiceFacade";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("real-data registration", () => {
  it("does not display a simulated registration OTP", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => root.render(<AuthPanel />));
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(container.contains(dialog)).toBe(false);
    const register = Array.from(dialog.querySelectorAll("button"))
      .find((button) => button.textContent?.includes("Create Account"));
    expect(register).toBeDefined();
    act(() => register!.click());
    expect(dialog.textContent).toContain("Registration is unavailable");
    expect(dialog.textContent).not.toContain("Demo Email OTP Code");
    act(() => root.unmount());
    container.remove();
  });

  it("authenticates without treating the previously selected partner as the account assignment", async () => {
    const profile = {
      id: "staff-a", name: "Example Staff", initials: "ES",
      email: "staff@example.test", role: "admin" as const, hospital_id: "assigned-clinic",
    };
    const authenticate = vi.spyOn(api.auth, "login").mockResolvedValue({
      status: "success", token: "test-token", profile,
    });
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      act(() => root.render(<AuthPanel />));
      const dialog = document.querySelector('[role="dialog"]')!;
      const email = dialog.querySelector<HTMLInputElement>('input[type="email"]')!;
      const password = dialog.querySelector<HTMLInputElement>('input[type="password"]')!;
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      act(() => {
        setValue.call(email, "staff@example.test");
        email.dispatchEvent(new Event("input", { bubbles: true }));
        setValue.call(password, "password123");
        password.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => dialog.querySelector("form")!.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      ));
      expect(authenticate).toHaveBeenCalledWith("staff@example.test", "password123");
      expect(mocks.login).toHaveBeenCalledWith(profile);
    } finally {
      act(() => root.unmount());
      container.remove();
      authenticate.mockRestore();
      mocks.login.mockClear();
    }
  });

  it("does not fall back to demo credentials when connected authentication fails", async () => {
    const authenticate = vi.spyOn(api.auth, "login").mockRejectedValue(new Error("Authentication unavailable"));
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    mocks.login.mockClear();
    try {
      act(() => root.render(<AuthPanel />));
      const dialog = document.querySelector('[role="dialog"]')!;
      const email = dialog.querySelector<HTMLInputElement>('input[type="email"]')!;
      const password = dialog.querySelector<HTMLInputElement>('input[type="password"]')!;
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      act(() => {
        setValue.call(email, "admin@agastyahomoeo.com");
        email.dispatchEvent(new Event("input", { bubbles: true }));
        setValue.call(password, "Admin@12345");
        password.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => dialog.querySelector("form")!.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      ));
      expect(authenticate).toHaveBeenCalledOnce();
      expect(mocks.login).not.toHaveBeenCalled();
      expect(dialog.textContent).toContain("Authentication unavailable");
      expect(dialog.textContent).not.toContain("Mock-only example accounts");
    } finally {
      act(() => root.unmount());
      container.remove();
      authenticate.mockRestore();
    }
  });
});
