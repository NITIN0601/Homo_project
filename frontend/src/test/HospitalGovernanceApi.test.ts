import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock("../core/api/client/httpClient", () => ({ USE: true, apiFetch: mocks.apiFetch }));

import { hospitalService } from "../domains/tenant-governance/api/hospitalService";

beforeEach(() => mocks.apiFetch.mockReset());

describe("partner governance API", () => {
  it("loads the selected partner and sends feature and delegation changes", async () => {
    mocks.apiFetch.mockResolvedValue({});
    const policy = { enabled: true, sections: ["doctor"] as const, features: ["enableTelemedicine"] as const };
    await hospitalService.platform.getHospital("partner id");
    await hospitalService.platform.updateHospitalFeatures(
      "partner id",
      { enableTelemedicine: false },
      { enabled: policy.enabled, sections: [...policy.sections], features: [...policy.features] },
    );
    expect(mocks.apiFetch).toHaveBeenNthCalledWith(1, "/hospitals/partner%20id");
    expect(mocks.apiFetch).toHaveBeenNthCalledWith(2, "/super-admin/hospitals/partner%20id/features", {
      method: "PUT",
      body: JSON.stringify({ features: { enableTelemedicine: false }, adminCustomization: policy }),
    });
  });
});
