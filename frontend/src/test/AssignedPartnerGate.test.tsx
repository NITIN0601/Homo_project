// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UserProfile } from "@core/types";

const mocks = vi.hoisted(() => ({
  user: null as UserProfile | null,
  getHospital: vi.fn(),
  logout: vi.fn(),
}));

vi.mock("../core/config/env", async (original) => {
  const module = await original<typeof import("../core/config/env")>();
  return { ...module, ENV: { ...module.ENV, USE_MOCK_DATA: false } };
});
vi.mock("../app/store", () => ({
  useAuth: () => ({ authUser: mocks.user, logout: mocks.logout }),
}));
vi.mock("@app/api/apiServiceFacade", () => ({
  api: { platform: { getHospital: mocks.getHospital } },
}));

import { AssignedPartnerGate } from "../app/AssignedPartnerGate";
import { registerHospitalTenant } from "../core/config/tenants";
import { VANILLA_DEFAULT_TENANT } from "../core/config/tenants/default";
import { ThemeProvider, useTenant } from "../core/tenancy/branding/ThemeProvider";

const partner = { ...VANILLA_DEFAULT_TENANT, id: "assigned-hospital-test", name: "Assigned Hospital", isActive: true };
const preview = { ...partner, id: "other-clinic-test", name: "Other Clinic", facilityType: "clinic" as const };

function PartnerContent() {
  const { tenant } = useTenant();
  return <p data-testid="partner-content">{tenant.id}: {tenant.name}</p>;
}

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("connected partner assignment", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mocks.user = {
      id: "test-patient",
      name: "Demo Patient",
      initials: "DP",
      email: "patient@example.test",
      role: "patient",
      phone: "",
      hospital_id: partner.id,
    };
    mocks.getHospital.mockResolvedValue(partner);
    registerHospitalTenant(preview);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    localStorage.clear();
  });

  async function renderGate() {
    await act(async () => root.render(
      <ThemeProvider initialTenantId={preview.id}>
        <AssignedPartnerGate><PartnerContent /></AssignedPartnerGate>
      </ThemeProvider>,
    ));
  }

  it.each(["patient", "admin", "staff"] as const)("loads the %s's assigned partner instead of a previous preview", async (role) => {
    mocks.user = { ...mocks.user!, role };
    await renderGate();
    expect(mocks.getHospital).toHaveBeenCalledWith(partner.id);
    expect(container.querySelector('[data-testid="partner-content"]')?.textContent).toBe(`${partner.id}: ${partner.name}`);
    expect(container.textContent).not.toContain(preview.name);
  });

  it.each(["patient", "admin", "staff"] as const)("blocks an unassigned %s and offers sign-out", async (role) => {
    mocks.user = { ...mocks.user!, role, hospital_id: undefined };
    await renderGate();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("no assigned partner");
    expect(container.querySelector('[data-testid="partner-content"]')).toBeNull();
    expect(mocks.getHospital).not.toHaveBeenCalled();
    act(() => container.querySelector("button")!.click());
    expect(mocks.logout).toHaveBeenCalledOnce();
  });

  it("does not mount patient content when the assigned partner cannot be loaded", async () => {
    mocks.getHospital.mockRejectedValue(new Error("Assigned hospital is unavailable"));
    await renderGate();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Assigned hospital is unavailable");
    expect(container.querySelector('[data-testid="partner-content"]')).toBeNull();
  });

  it.each([
    { ...partner, id: preview.id },
    { ...partner, isActive: false },
  ])("rejects a mismatched or inactive partner configuration", async (response) => {
    mocks.getHospital.mockResolvedValue(response);
    await renderGate();
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="partner-content"]')).toBeNull();
  });

  it("preserves controller preview without requiring an assigned hospital", async () => {
    mocks.user = { ...mocks.user!, role: "super_admin", hospital_id: undefined };
    await renderGate();
    expect(mocks.getHospital).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="partner-content"]')?.textContent).toBe(`${preview.id}: ${preview.name}`);
  });
});
