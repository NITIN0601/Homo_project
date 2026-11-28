// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listHospitals: vi.fn(),
  getHospital: vi.fn(),
  updateHospitalFeatures: vi.fn(),
  updateHospital: vi.fn(),
  getEnvironmentStatus: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
}));

vi.mock("../core/config", async (importOriginal) => ({
  ...await importOriginal<typeof import("../core/config")>(),
  USE_MOCK_DATA: false,
}));
vi.mock("@app/store", () => ({
  useRequireRole: vi.fn(),
  useAuth: () => ({ authUser: { role: "super_admin", email: "admin@example.test" } }),
  useNavigation: () => ({ navigateTo: vi.fn() }),
}));
vi.mock("@core/tenancy", async (importOriginal) => ({
  ...await importOriginal<typeof import("@core/tenancy")>(),
  useTenant: () => ({ tenant: { id: "default" }, setTenantId: vi.fn(), updateTenant: vi.fn() }),
}));
vi.mock("@app/api/apiServiceFacade", () => ({
  api: { platform: {
    listHospitals: mocks.listHospitals,
    getHospital: mocks.getHospital,
    updateHospitalFeatures: mocks.updateHospitalFeatures,
    updateHospital: mocks.updateHospital,
    getEnvironmentStatus: mocks.getEnvironmentStatus,
  } },
}));
vi.mock("@shared/ui", async (importOriginal) => ({
  ...await importOriginal<typeof import("@shared/ui")>(),
  useToast: () => ({ error: mocks.error, success: mocks.success }),
}));

import { VANILLA_DEFAULT_TENANT } from "../core/config/tenants/default";
import { SuperAdminDashboard } from "../domains/tenant-governance/pages/SuperAdminDashboard";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("super admin partner governance", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getEnvironmentStatus.mockResolvedValue({ use_mock_data: false });
    localStorage.clear();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    localStorage.clear();
  });

  it("shows an empty roster instead of built-in demo tenants", async () => {
    mocks.listHospitals.mockResolvedValue([]);
    await act(async () => root.render(<SuperAdminDashboard />));
    expect(container.textContent).toContain("No partners enrolled yet.");
    expect(container.textContent).not.toContain("General Healthcare Hospital");
    expect(container.textContent).toContain("No partner selected");
  });

  it("opens current partner settings by name and saves feature governance", async () => {
    const partner = {
      ...VANILLA_DEFAULT_TENANT,
      id: "clinic-test",
      name: "Synthetic Partner",
      features: { ...VANILLA_DEFAULT_TENANT.features, enableTelemedicine: true },
      featureLimits: { ...VANILLA_DEFAULT_TENANT.features, enableTelemedicine: true },
      adminCustomization: { enabled: false, sections: [], features: [] },
    };
    mocks.listHospitals.mockResolvedValue([partner]);
    mocks.getHospital.mockResolvedValue(partner);
    mocks.updateHospitalFeatures.mockResolvedValue({
      features: { ...partner.features, enableTelemedicine: false },
    });

    await act(async () => root.render(<SuperAdminDashboard />));
    const name = container.querySelector<HTMLButtonElement>('[aria-label="Manage features for Synthetic Partner"]')!;
    await act(async () => name.click());
    expect(mocks.getHospital).toHaveBeenCalledWith("clinic-test");
    const label = Array.from(document.querySelectorAll("label")).find((item) =>
      item.textContent?.includes("Telemedicine & Outpatient Remote Calls"),
    )!;
    const toggle = label.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(toggle.checked).toBe(true);
    act(() => toggle.click());
    const save = Array.from(document.querySelectorAll("button")).find((item) =>
      item.textContent?.includes("Save Feature Governance"),
    )!;
    await act(async () => save.click());
    expect(mocks.updateHospitalFeatures).toHaveBeenCalledWith(
      "clinic-test",
      { enableTelemedicine: false },
      { enabled: false, sections: [], features: [] },
    );
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(container.textContent).not.toContain("📹 Telehealth");
  });

  it("keeps the editor open when saving fails", async () => {
    const partner = { ...VANILLA_DEFAULT_TENANT, id: "clinic-test", name: "Synthetic Partner" };
    mocks.listHospitals.mockResolvedValue([partner]);
    mocks.getHospital.mockResolvedValue(partner);
    mocks.updateHospitalFeatures.mockRejectedValue(new Error("Save unavailable"));
    await act(async () => root.render(<SuperAdminDashboard />));
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Manage features for Synthetic Partner"]')!.click());
    const save = Array.from(document.querySelectorAll("button")).find((item) =>
      item.textContent?.includes("Save Feature Governance"),
    )!;
    await act(async () => save.click());
    expect(mocks.error).toHaveBeenCalledWith("Save unavailable");
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it("saves a tenant Place ID without sending an immutable hospital ID in the update body", async () => {
    const partner = {
      ...VANILLA_DEFAULT_TENANT,
      id: "clinic-test",
      name: "Synthetic Partner",
      doctor: { ...VANILLA_DEFAULT_TENANT.doctor, email: "doctor@example.test" },
    };
    mocks.listHospitals.mockResolvedValue([partner]);
    mocks.updateHospital.mockResolvedValue({});
    await act(async () => root.render(<SuperAdminDashboard />));
    act(() => container.querySelector<HTMLButtonElement>('button[title^="Update hospital branding"]')!.click());
    const field = document.querySelector<HTMLInputElement>('input[placeholder="Google Business Profile Place ID"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, "place-test");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const form = field.closest("form")!;
    await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(mocks.updateHospital).toHaveBeenCalledWith(
      "clinic-test",
      expect.objectContaining({ contact: expect.objectContaining({ googlePlaceId: "place-test" }) }),
    );
    expect(mocks.updateHospital.mock.calls[0][1]).not.toHaveProperty("id");
  });

  it("reports missing feature settings without crashing the roster", async () => {
    const { features: _features, branding: _branding, ...partner } = VANILLA_DEFAULT_TENANT;
    const incomplete = { ...partner, id: "incomplete", name: "Incomplete Partner" };
    mocks.listHospitals.mockResolvedValue([incomplete]);
    mocks.getHospital.mockResolvedValue(incomplete);
    await act(async () => root.render(<SuperAdminDashboard />));
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Manage features for Incomplete Partner"]')!.click());
    expect(mocks.error).toHaveBeenCalledWith("Feature settings are missing for 'Incomplete Partner'.");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("opens the most recently selected partner when requests finish out of order", async () => {
    const first = { ...VANILLA_DEFAULT_TENANT, id: "first", name: "First Partner" };
    const second = { ...VANILLA_DEFAULT_TENANT, id: "second", name: "Second Partner" };
    let resolveFirst!: (value: typeof first) => void;
    mocks.listHospitals.mockResolvedValue([first, second]);
    mocks.getHospital
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
      .mockResolvedValueOnce(second);
    await act(async () => root.render(<SuperAdminDashboard />));
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Manage features for First Partner"]')!.click());
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Manage features for Second Partner"]')!.click());
    await act(async () => resolveFirst(first));
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Second Partner");
    expect(document.querySelector('[role="dialog"]')?.textContent).not.toContain("First Partner");
  });
});
