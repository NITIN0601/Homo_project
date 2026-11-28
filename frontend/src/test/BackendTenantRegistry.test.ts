// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

vi.mock("../core/config/env", async (original) => ({
  ...await original<typeof import("../core/config/env")>(),
  ENV: { ...(await original<typeof import("../core/config/env")>()).ENV, USE_MOCK_DATA: false },
}));

describe("backend-connected tenant registry", () => {
  it("does not list built-in or previously cached demo partners", async () => {
    localStorage.setItem("hospital_tenants_custom_registry_v1", JSON.stringify({
      apollo: { id: "apollo", name: "Cached Apollo" },
    }));
    const registry = await import("../core/config/tenants");
    expect(registry.getAllHospitalTenants()).toEqual([]);
    localStorage.removeItem("hospital_tenants_custom_registry_v1");
  });
});
