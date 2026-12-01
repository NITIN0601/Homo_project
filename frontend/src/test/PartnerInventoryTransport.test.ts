// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { dispensaryService } from "../domains/dispensary-pharmacy/api/dispensaryService";
import { tokenStorage } from "../core/security/tokenStorage";

afterEach(() => {
  vi.restoreAllMocks();
  tokenStorage.clearToken();
});

it("loads every inventory page through the authenticated partner endpoint", async () => {
  tokenStorage.setToken("synthetic-token");
  const firstPage = [{ id: "item-0" }];
  const fetch = vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response(JSON.stringify(firstPage)))
    .mockResolvedValueOnce(new Response(JSON.stringify([{ id: "last-item" }])))
    .mockResolvedValueOnce(new Response(JSON.stringify([])));
  const result = await dispensaryService.inventory.getForHospital("clinic/a");
  expect(result).toHaveLength(2);
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(fetch.mock.calls[0][0]).toContain("/hospitals/clinic%2Fa/inventory?limit=200&offset=0");
  expect(fetch.mock.calls[1][0]).toContain("limit=200&offset=1");
  expect(fetch.mock.calls[2][0]).toContain("limit=200&offset=2");
  expect(fetch.mock.calls[0][1]?.headers).toMatchObject({ Authorization: "Bearer synthetic-token" });
});

it("surfaces an unprovisioned partner instead of returning empty inventory", async () => {
  const detail = "Partner is not provisioned or accessible in the inventory database.";
  vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    new Response(JSON.stringify({ detail }), { status: 503 }),
  );
  await expect(dispensaryService.inventory.getForHospital("clinic-a")).rejects.toThrow(detail);
});
