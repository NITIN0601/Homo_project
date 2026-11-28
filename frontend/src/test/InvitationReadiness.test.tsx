// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

vi.mock("@core/config", async (importOriginal) => {
  const original = await importOriginal<typeof import("../core/config")>();
  return { ...original, USE_MOCK_DATA: false };
});
vi.mock("@app/store", () => ({
  useAuth: () => ({ login: vi.fn() }),
  useNavigation: () => ({ navigateTo: vi.fn() }),
}));
vi.mock("@core/tenancy", () => ({ useTenant: () => ({ tenant: { name: "Clinic A" } }) }));

import { JoinHospitalPage } from "../domains/tenant-governance/pages/JoinHospitalPage";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("real-data invitation activation", () => {
  it("offers email invitation activation without the unconfigured Google path", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => root.render(<JoinHospitalPage />));
    expect(container.textContent).toContain("Create Portal Password");
    expect(container.querySelector("#join-password")?.getAttribute("placeholder")).toContain("Minimum 8 characters");
    expect(container.textContent).not.toContain("Activate with Google");
    expect(container.querySelector("form")).not.toBeNull();
    act(() => root.unmount());
    container.remove();
  });
});
