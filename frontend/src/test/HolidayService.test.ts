import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../core/config", async (importOriginal) => ({
  ...await importOriginal<typeof import("../core/config")>(),
  USE_MOCK_DATA: false,
}));
vi.mock("../core/api/client/httpClient", () => ({ apiFetch: vi.fn() }));

import { apiFetch } from "../core/api/client/httpClient";
import { clearHolidayCache, fetchPublicHolidays } from "../domains/scheduling/api/holidayService";

const india = { id: "india-clinic", holidayCalendar: { countryId: "indian", languageCode: "en" } };
const usa = { id: "usa-clinic", holidayCalendar: { countryId: "usa", languageCode: "en" } };

describe("tenant holiday service", () => {
  beforeEach(() => {
    vi.mocked(apiFetch).mockReset();
    clearHolidayCache(india, 2026);
    clearHolidayCache(usa, 2026);
  });

  it("isolates cache and requests for clinics with different calendars", async () => {
    const indiaHoliday = { date: "2026-01-26", name: "Republic Day", type: "national", source: "google" };
    const usaHoliday = { date: "2026-07-04", name: "Independence Day", type: "public", source: "google" };
    vi.mocked(apiFetch)
      .mockResolvedValueOnce({ holidays: [indiaHoliday] })
      .mockResolvedValueOnce({ holidays: [usaHoliday] });
    expect(await fetchPublicHolidays(india, 2026)).toEqual([indiaHoliday]);
    expect(await fetchPublicHolidays(usa, 2026)).toEqual([usaHoliday]);
    expect(await fetchPublicHolidays(india, 2026)).toEqual([indiaHoliday]);
    expect(apiFetch).toHaveBeenCalledTimes(2);
    expect(apiFetch).toHaveBeenNthCalledWith(2, "/calendar/holidays?year=2026", {
      headers: { "X-Tenant-ID": "usa-clinic", "X-Hospital-ID": "usa-clinic" },
    });
  });

  it("surfaces unconfigured calendars and failed feeds without caching a success", async () => {
    vi.mocked(apiFetch).mockRejectedValueOnce(new Error("This clinic has no holiday calendar configured."));
    await expect(fetchPublicHolidays({ id: "unknown", holidayCalendar: null }, 2026)).rejects.toThrow("no holiday calendar");
    vi.mocked(apiFetch).mockRejectedValueOnce(new Error("offline"));
    await expect(fetchPublicHolidays(usa, 2026)).rejects.toThrow("offline");
    vi.mocked(apiFetch).mockResolvedValueOnce({ holidays: [] });
    await expect(fetchPublicHolidays(usa, 2026)).resolves.toEqual([]);
  });

  it("refetches an automatic calendar when the facility country changes", async () => {
    const automatic = { id: "clinic", country: "India", holidayCalendar: { countryId: null, languageCode: "en" } };
    const moved = { ...automatic, country: "United States" };
    clearHolidayCache(automatic, 2026);
    clearHolidayCache(moved, 2026);
    vi.mocked(apiFetch)
      .mockResolvedValueOnce({ holidays: [{ name: "India holiday" }] })
      .mockResolvedValueOnce({ holidays: [{ name: "US holiday" }] });
    expect(await fetchPublicHolidays(automatic, 2026)).toEqual([{ name: "India holiday" }]);
    expect(await fetchPublicHolidays(moved, 2026)).toEqual([{ name: "US holiday" }]);
    expect(apiFetch).toHaveBeenCalledTimes(2);
  });

  it("clears only the selected tenant's cached feed", async () => {
    vi.mocked(apiFetch).mockResolvedValue({ holidays: [] });
    await fetchPublicHolidays(india, 2026);
    await fetchPublicHolidays(usa, 2026);
    clearHolidayCache(india, 2026);
    await fetchPublicHolidays(india, 2026);
    await fetchPublicHolidays(usa, 2026);
    expect(apiFetch).toHaveBeenCalledTimes(3);
  });

  it("does not cache an old response after the cache is invalidated", async () => {
    let resolveOld!: (value: object) => void;
    vi.mocked(apiFetch)
      .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }))
      .mockResolvedValueOnce({ holidays: [{ name: "fresh" }] });
    const oldRequest = fetchPublicHolidays(india, 2026);
    clearHolidayCache(india, 2026);
    await fetchPublicHolidays(india, 2026);
    resolveOld({ holidays: [{ name: "stale" }] });
    await oldRequest;
    expect(await fetchPublicHolidays(india, 2026)).toEqual([{ name: "fresh" }]);
  });
});
