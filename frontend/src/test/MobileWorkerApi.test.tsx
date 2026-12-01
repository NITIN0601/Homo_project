// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock("@app/store", () => ({ useNavigation: () => ({ navigateTo: vi.fn() }) }));
vi.mock("@core/tenancy", () => ({ useTenant: () => ({ tenant: { id: "clinic", name: "Clinic" } }) }));
vi.mock("../core/api/client/httpClient", () => ({ apiFetch: state.apiFetch }));

import { MobileWorkerPage } from "../domains/clinical-ehr/pages/MobileWorkerPage";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("mobile worker API", () => {
  afterEach(() => state.apiFetch.mockReset());

  it("uses the tenant-scoped client and displays record load errors", async () => {
    state.apiFetch.mockRejectedValue(new Error("Clinical records unavailable"));
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => root.render(<MobileWorkerPage />));
    const button = Array.from(container.querySelectorAll("button")).find((item) => item.textContent?.includes("Records"));
    expect(button).toBeDefined();
    await act(async () => button!.click());
    expect(state.apiFetch).toHaveBeenCalledWith("/patient-records?view=mobile", {
      headers: { "X-Tenant-ID": "clinic", "X-Hospital-ID": "clinic" },
      signal: expect.any(AbortSignal),
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Clinical records unavailable");
    expect(container.textContent).not.toContain("No consultation records found");
    act(() => root.unmount());
  });
});
