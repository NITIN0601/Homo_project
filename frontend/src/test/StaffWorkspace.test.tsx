// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdminTab, UserProfile } from "@core/types";

const state = vi.hoisted(() => ({
  user: {
    id: "staff-a", name: "Synthetic Staff", initials: "SS", email: "staff@example.test",
    role: "staff", hospital_id: "clinic-a", tenant_role: "pharmacy_staff", permissions: ["inventory.read"],
  } as UserProfile,
  tenant: "clinic-a",
  tab: "inventory" as AdminTab,
  setAdminTab: vi.fn(),
  getForHospital: vi.fn(),
}));
vi.mock("../core/config", async (original) => ({ ...await original<typeof import("../core/config")>(), USE_MOCK_DATA: false }));
vi.mock("../app/store", () => ({
  useAuth: () => ({ authUser: state.user }),
  useClinical: () => ({ inventory: [{ name: "Demo inventory" }] }),
  useNavigation: () => ({ adminTab: state.tab, setAdminTab: state.setAdminTab }),
}));
vi.mock("../core/tenancy/branding/ThemeProvider", () => ({
  useTenant: () => ({ tenant: { id: state.tenant, name: "Synthetic Clinic" } }),
}));
vi.mock("../domains/dispensary-pharmacy/api/dispensaryService", () => ({
  dispensaryService: { inventory: { getForHospital: state.getForHospital } },
}));

import { StaffWorkspace } from "../app/admin/StaffWorkspace";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("staff inventory workspace", () => {
  beforeEach(() => {
    state.user = {
      id: "staff-a", name: "Synthetic Staff", initials: "SS", email: "staff@example.test",
      role: "staff", hospital_id: "clinic-a", tenant_role: "pharmacy_staff", permissions: ["inventory.read"],
    };
    state.tenant = "clinic-a";
    state.tab = "inventory";
    state.getForHospital.mockResolvedValue([{ id: "item-a", name: "Synthetic remedy", potency: "30C", stockQty: 4, reorderQty: 5 }]);
  });
  afterEach(() => { vi.clearAllMocks(); });

  it("loads only the assigned partner's inventory and exposes no write controls", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      await act(async () => root.render(<StaffWorkspace />));
      expect(state.getForHospital).toHaveBeenCalledWith("clinic-a", expect.any(AbortSignal));
      expect(container.textContent).toContain("Synthetic remedy");
      expect(container.textContent).toContain("Read-only");
      expect(container.textContent).not.toContain("Demo inventory");
      expect(container.querySelectorAll("button")).toHaveLength(0);
    } finally { act(() => root.unmount()); }
  });

  it("shows each inventory value in the mobile cards and desktop table", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      await act(async () => root.render(<StaffWorkspace />));
      const card = container.querySelector("ul li");
      const row = container.querySelector("tbody tr");
      for (const value of ["Synthetic remedy", "30C", "4", "5"]) {
        expect(card?.textContent).toContain(value);
        expect(row?.textContent).toContain(value);
      }
      expect(container.querySelectorAll('thead th[scope="col"]')).toHaveLength(4);
      expect(row?.querySelector('th[scope="row"]')?.textContent).toBe("Synthetic remedy");
    } finally { act(() => root.unmount()); }
  });

  it("fails closed for missing permission, mismatched partner and unauthorized routes", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      state.user.permissions = [];
      await act(async () => root.render(<StaffWorkspace />));
      expect(container.textContent).toContain("No staff workspace");
      expect(state.getForHospital).not.toHaveBeenCalled();
      state.user.permissions = ["inventory.read"];
      state.tenant = "clinic-b";
      await act(async () => root.render(<StaffWorkspace />));
      expect(container.textContent).toContain("does not match");
      expect(state.getForHospital).not.toHaveBeenCalled();
      state.tenant = "clinic-a";
      state.tab = "patients";
      await act(async () => root.render(<StaffWorkspace />));
      expect(container.textContent).toContain("not available in the staff workspace");
      expect(state.getForHospital).not.toHaveBeenCalled();
    } finally { act(() => root.unmount()); }
  });

  it("removes displayed inventory if permission is revoked and reports backend failures", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      await act(async () => root.render(<StaffWorkspace />));
      expect(container.textContent).toContain("Synthetic remedy");
      state.user.permissions = [];
      await act(async () => root.render(<StaffWorkspace />));
      expect(container.textContent).not.toContain("Synthetic remedy");
      state.user.permissions = ["inventory.read"];
      state.getForHospital.mockRejectedValueOnce(new Error("Access denied"));
      await act(async () => root.render(<StaffWorkspace />));
      expect(container.textContent).toContain("Could not load inventory: Access denied");
    } finally { act(() => root.unmount()); }
  });
});
