// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  tenant: {
    id: "india", holidayCalendar: { countryId: "indian" as string | null, languageCode: "en" },
    contact: undefined as { address: { country: string } } | undefined, doctor: { name: "Doctor" },
  },
  fetch: vi.fn(),
  apiFetch: vi.fn(),
}));
vi.mock("../core/config", async (importOriginal) => ({
  ...await importOriginal<typeof import("../core/config")>(),
  USE_MOCK_DATA: false,
}));
vi.mock("../core/api/client/httpClient", () => ({ apiFetch: state.apiFetch }));
vi.mock("@core/tenancy", () => ({ useTenant: () => ({ tenant: state.tenant }) }));
vi.mock("@app/store", () => ({
  useScheduling: () => ({
    blockedDates: [], hospitalTimeInfo: { todayYMD: "2026-01-01" }, userTzInfo: { todayYMD: "2026-01-01" },
  }),
}));
vi.mock("../domains/scheduling/api/holidayService", () => ({
  fetchPublicHolidays: state.fetch, clearHolidayCache: vi.fn(),
}));
vi.mock("../domains/scheduling/components/CalendarGrid", () => ({
  CalendarGrid: ({ holidaysMap }: { holidaysMap: Map<string, { name: string }> }) =>
    <div>{Array.from(holidaysMap.values()).map((holiday) => holiday.name).join(",")}</div>,
}));

import { CalendarPicker } from "../domains/scheduling/components/CalendarPicker";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("clinic holiday switching", () => {
  afterEach(() => {
    state.fetch.mockReset();
    state.apiFetch.mockReset();
  });

  it("ignores a late response from the previous clinic", async () => {
    let resolveIndia!: (holidays: object[]) => void;
    let resolveUsa!: (holidays: object[]) => void;
    state.tenant = { id: "india", holidayCalendar: { countryId: "indian", languageCode: "en" }, contact: undefined, doctor: { name: "Doctor" } };
    state.fetch
      .mockImplementationOnce(() => new Promise((resolve) => { resolveIndia = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveUsa = resolve; }));
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => root.render(<CalendarPicker />));
    state.tenant = { id: "usa", holidayCalendar: { countryId: "usa", languageCode: "en" }, contact: undefined, doctor: { name: "Doctor" } };
    await act(async () => root.render(<CalendarPicker />));
    await act(async () => resolveUsa([{ date: "2026-01-01", name: "US holiday", type: "public", source: "google" }]));
    expect(container.textContent).toContain("US holiday");
    await act(async () => resolveIndia([{ date: "2026-01-01", name: "India holiday", type: "public", source: "google" }]));
    expect(container.textContent).not.toContain("India holiday");
    expect(container.textContent).toContain("US holiday");
    act(() => root.unmount());
  });

  it("hides loaded holidays while a different clinic is loading", async () => {
    state.tenant = { id: "india", holidayCalendar: { countryId: "indian", languageCode: "en" }, contact: undefined, doctor: { name: "Doctor" } };
    state.fetch
      .mockResolvedValueOnce([{ date: "2026-01-01", name: "India holiday", type: "public", source: "google" }])
      .mockImplementationOnce(() => new Promise(() => {}));
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => root.render(<CalendarPicker />));
    expect(container.textContent).toContain("India holiday");
    state.tenant = { id: "usa", holidayCalendar: { countryId: "usa", languageCode: "en" }, contact: undefined, doctor: { name: "Doctor" } };
    await act(async () => root.render(<CalendarPicker />));
    expect(container.textContent).not.toContain("India holiday");
    act(() => root.unmount());
  });

  it("reloads an automatic calendar when the same clinic changes country", async () => {
    state.tenant = { id: "clinic", holidayCalendar: { countryId: null, languageCode: "en" },
      contact: { address: { country: "India" } }, doctor: { name: "Doctor" } };
    state.fetch
      .mockResolvedValueOnce([{ date: "2026-01-01", name: "India holiday", type: "public", source: "google" }])
      .mockImplementationOnce(() => new Promise(() => {}));
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => root.render(<CalendarPicker />));
    expect(container.textContent).toContain("India holiday");
    state.tenant = { ...state.tenant, contact: { address: { country: "United States" } } };
    await act(async () => root.render(<CalendarPicker />));
    expect(container.textContent).not.toContain("India holiday");
    expect(state.fetch).toHaveBeenLastCalledWith(
      { id: "clinic", country: "United States", holidayCalendar: { countryId: null, languageCode: "en" } }, 2026, expect.any(AbortSignal),
    );
    act(() => root.unmount());
  });

  it("keeps a late initial load from overwriting a completed sync", async () => {
    let resolveInitial!: (holidays: object[]) => void;
    state.tenant = { id: "india", holidayCalendar: { countryId: "indian", languageCode: "en" }, contact: undefined, doctor: { name: "Doctor" } };
    state.fetch
      .mockImplementationOnce(() => new Promise((resolve) => { resolveInitial = resolve; }))
      .mockResolvedValueOnce([{ date: "2026-01-01", name: "Fresh holiday", type: "public", source: "google" }]);
    state.apiFetch.mockResolvedValue({});
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => root.render(<CalendarPicker adminMode />));
    const signal = state.fetch.mock.calls[0][2] as AbortSignal;
    const sync = Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.includes("Sync holidays"));
    expect(sync).toBeDefined();
    await act(async () => sync!.click());
    expect(signal.aborted).toBe(true);
    expect(container.textContent).toContain("Fresh holiday");
    await act(async () => resolveInitial([{ date: "2026-01-01", name: "Stale holiday", type: "public", source: "google" }]));
    expect(container.textContent).not.toContain("Stale holiday");
    expect(container.textContent).toContain("Fresh holiday");
    act(() => root.unmount());
  });
});
