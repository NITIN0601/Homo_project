import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../core/security/tokenStorage", () => ({ tokenStorage: { getToken: () => null } }));
vi.mock("../core/tenancy/identity/tenantResolver", () => ({
  getSelectedTenantId: () => "clinic",
  resolveActiveHospitalTenant: () => ({ id: "clinic" }),
}));

import { coreFetch } from "../core/api/client/httpClient";

describe("HTTP retry policy", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("does not retry a non-transient client error", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail: "Not authorized" }), {
      status: 403, headers: { "Content-Type": "application/json" },
    }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(coreFetch("/api/v1", "/test")).rejects.toMatchObject({ status: 403, message: "Not authorized" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
