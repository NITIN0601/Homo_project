// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  user: { id: "admin-1", role: "admin", hospital_id: "" },
  tenant: { id: "default" },
  getHospital: vi.fn(),
  register: vi.fn(),
  setTenantId: vi.fn(),
  logout: vi.fn(),
}));

vi.mock("../core/config", async (original) => ({
  ...await original<typeof import("../core/config")>(),
  USE_MOCK_DATA: false,
}));
vi.mock("../app/store", () => ({
  useAuth: () => ({ authUser: mocks.user, logout: mocks.logout }),
}));
vi.mock("../core/tenancy/branding/ThemeProvider", () => ({
  useTenant: () => ({ tenant: mocks.tenant, setTenantId: mocks.setTenantId }),
}));
vi.mock("../core/config/tenants", () => ({ registerHospitalTenant: mocks.register }));
vi.mock("@app/api/apiServiceFacade", () => ({
  api: { platform: { getHospital: mocks.getHospital } },
}));

import { AssignedPartnerGate } from "../app/AssignedPartnerGate";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("assigned admin partner", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.user = { id: "admin-1", role: "admin", hospital_id: "" };
    mocks.tenant = { id: "default" };
    mocks.setTenantId.mockImplementation((id: string) => { mocks.tenant = { id }; });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("blocks an admin without an assigned partner", async () => {
    await act(async () => root.render(<AssignedPartnerGate><p>Admin content</p></AssignedPartnerGate>));
    expect(container.textContent).toContain("no assigned partner");
    expect(container.textContent).not.toContain("Admin content");
    expect(mocks.getHospital).not.toHaveBeenCalled();
  });

  it("loads and selects the assigned partner before showing admin content", async () => {
    mocks.user.hospital_id = "clinic-a";
    const partner = { id: "clinic-a", branding: {}, features: {}, contact: {} };
    mocks.getHospital.mockResolvedValue(partner);
    await act(async () => root.render(<AssignedPartnerGate><p>Admin content</p></AssignedPartnerGate>));
    expect(mocks.getHospital).toHaveBeenCalledWith("clinic-a");
    expect(mocks.register).toHaveBeenCalledWith(partner);
    expect(mocks.setTenantId).toHaveBeenCalledWith("clinic-a");
    expect(container.textContent).toContain("Admin content");
  });

  it("blocks an unavailable or mismatched partner", async () => {
    mocks.user.hospital_id = "clinic-a";
    mocks.getHospital.mockResolvedValue({ id: "clinic-b", branding: {}, features: {}, contact: {} });
    await act(async () => root.render(<AssignedPartnerGate><p>Admin content</p></AssignedPartnerGate>));
    expect(container.textContent).toContain("configuration is incomplete or invalid");
    expect(container.textContent).not.toContain("Admin content");
    expect(mocks.setTenantId).not.toHaveBeenCalled();
  });

  it("does not apply an earlier user's pending partner response", async () => {
    let resolveFirst!: (value: object) => void;
    mocks.user.hospital_id = "clinic-a";
    mocks.getHospital.mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }));
    await act(async () => root.render(<AssignedPartnerGate><p>Admin content</p></AssignedPartnerGate>));
    mocks.user = { id: "admin-2", role: "admin", hospital_id: "clinic-b" };
    const second = { id: "clinic-b", branding: {}, features: {}, contact: {} };
    mocks.getHospital.mockResolvedValueOnce(second);
    await act(async () => root.render(<AssignedPartnerGate><p>Admin content</p></AssignedPartnerGate>));
    await act(async () => resolveFirst({ id: "clinic-a", branding: {}, features: {}, contact: {} }));
    expect(mocks.setTenantId).toHaveBeenCalledTimes(1);
    expect(mocks.setTenantId).toHaveBeenCalledWith("clinic-b");
    expect(container.textContent).toContain("Admin content");
  });
});
