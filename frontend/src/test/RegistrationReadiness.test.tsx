// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

vi.mock("../core/config", async (importOriginal) => {
  const original = await importOriginal<typeof import("../core/config")>();
  return { ...original, USE_MOCK_DATA: false };
});
vi.mock("@app/store", () => ({
  useAuth: () => ({
    authUser: null,
    isAuthModalOpen: true,
    login: vi.fn(),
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
});
