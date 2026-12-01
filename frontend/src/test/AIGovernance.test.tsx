// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock("../core/api/client/httpClient", () => ({ apiFetch: mocks.apiFetch, USE: true }));

import { AIGovernance } from "../app/admin/AIGovernance";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

afterEach(() => mocks.apiFetch.mockReset());

it("shows the super-admin requirement when AI governance is disabled", async () => {
  mocks.apiFetch.mockResolvedValue({
    enabled: false, llmConfig: null, configurationEditable: false, usageAvailable: false, liveProvidersAvailable: false,
  });
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(<AIGovernance hospitalId="clinic-a" />));
  expect(container.textContent).toContain("A super administrator must enable AI Governance");
  expect(container.querySelector("form")).toBeNull();
  expect(mocks.apiFetch.mock.calls[0][0]).toBe("/hospitals/clinic-a/ai-governance");
  act(() => root.unmount());
});

it("saves only provider and model metadata and labels unavailable capabilities", async () => {
  const result = {
    enabled: true, llmConfig: { provider: "groq", modelId: "synthetic-model" },
    configurationEditable: true, usageAvailable: false, liveProvidersAvailable: false,
  };
  mocks.apiFetch.mockResolvedValue(result);
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(<AIGovernance hospitalId="clinic-a" />));
  expect(container.textContent).toContain("API key storage, and usage reporting are not available");
  expect(container.querySelector('input[type="password"]')).toBeNull();
  await act(async () => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(mocks.apiFetch).toHaveBeenLastCalledWith("/hospitals/clinic-a/ai-governance", {
    method: "PUT",
    body: JSON.stringify({ llmConfig: result.llmConfig }),
  });
  expect(container.querySelector('[role="status"]')?.textContent).toContain("settings saved");
  act(() => root.unmount());
});

it("shows backend errors instead of fabricating usage or settings", async () => {
  mocks.apiFetch.mockRejectedValue(new Error("Access denied"));
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(<AIGovernance hospitalId="clinic-a" />));
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("Access denied");
  expect(container.querySelector("form")).toBeNull();
  act(() => root.unmount());
});
