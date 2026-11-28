// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

vi.mock("../core/config/env", async (original) => {
  const module = await original<typeof import("../core/config/env")>();
  return { ...module, ENV: { ...module.ENV, USE_MOCK_DATA: false } };
});

import { ThemeProvider, useTenant } from "../core/tenancy/branding/ThemeProvider";
import { registerHospitalTenant } from "../core/config/tenants";
import { VANILLA_DEFAULT_TENANT } from "../core/config/tenants/default";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it("ignores stale local overrides and does not reset a partner when another partner changes", async () => {
  const partner = { ...VANILLA_DEFAULT_TENANT, id: "clinic-a", name: "Current Partner" };
  localStorage.setItem("hospital_tenant_custom_v1_clinic-a", JSON.stringify({ name: "Stale Partner" }));
  registerHospitalTenant(partner);
  const Consumer = () => {
    const { tenant, updateTenant } = useTenant();
    return <button onClick={() => updateTenant({ name: "Saved Partner" })}>{tenant.name}</button>;
  };
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => root.render(<ThemeProvider initialTenantId="clinic-a"><Consumer /></ThemeProvider>));
  expect(container.textContent).toBe("Current Partner");
  act(() => container.querySelector("button")!.click());
  act(() => registerHospitalTenant({ ...partner, id: "clinic-b" }));
  expect(container.textContent).toBe("Saved Partner");
  act(() => root.unmount());
  container.remove();
  localStorage.removeItem("hospital_tenant_custom_v1_clinic-a");
  localStorage.removeItem("hospital_tenants_custom_registry_v1");
});

it("loads and selects a tenant from the backend directory using the current hostname", async () => {
  const tenant = {
    ...VANILLA_DEFAULT_TENANT,
    id: "runtime-clinic",
    slug: "runtime-clinic",
    name: "Runtime Clinic",
    domain: window.location.hostname,
  };
  const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({
    ok: true,
    status: 200,
    statusText: "OK",
    json: async () => [tenant],
  } as Response);
  const Consumer = () => {
    const { tenant: currentTenant } = useTenant();
    return <span>{currentTenant.name}</span>;
  };
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);

  act(() => root.render(<ThemeProvider><Consumer /></ThemeProvider>));
  await vi.waitFor(() => expect(container.textContent).toBe("Runtime Clinic"));

  expect(fetchMock).toHaveBeenCalledWith(
    expect.stringContaining("/hospitals?active_only=true"),
    expect.objectContaining({ headers: expect.objectContaining({ "X-Tenant-ID": "default" }) }),
  );
  act(() => root.unmount());
  container.remove();
  fetchMock.mockRestore();
});

it("loads only the tenant configured for a partner website", async () => {
  const tenant = {
    ...VANILLA_DEFAULT_TENANT,
    id: "site-partner-theme-test",
    slug: "site-partner-theme-test",
    name: "Configured Partner",
  };
  const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({
    ok: true,
    status: 200,
    statusText: "OK",
    json: async () => tenant,
  } as Response);
  const Consumer = () => {
    const { tenant: currentTenant } = useTenant();
    return <span>{currentTenant.name}</span>;
  };
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);

  act(() => root.render(
    <ThemeProvider initialTenantId="site-partner-theme-test">
      <Consumer />
    </ThemeProvider>,
  ));
  await vi.waitFor(() => expect(container.textContent).toBe("Configured Partner"));

  expect(fetchMock).toHaveBeenCalledWith(
    expect.stringContaining("/hospitals/site-partner-theme-test"),
    expect.any(Object),
  );
  expect(fetchMock).not.toHaveBeenCalledWith(
    expect.stringContaining("/hospitals?active_only=true"),
    expect.any(Object),
  );
  act(() => root.unmount());
  container.remove();
  fetchMock.mockRestore();
});
