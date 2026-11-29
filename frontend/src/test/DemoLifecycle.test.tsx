// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { INITIAL_STATE } from "../app/store/appInitialState";
import { STORAGE_KEYS } from "../core/config";
import { useAppDataSync, useAppTimezone } from "../app/store/useAppLifecycle";

const requests = vi.hoisted(() => ({
  blockedDates: vi.fn(),
  appointments: vi.fn(),
  geo: vi.fn(),
}));

vi.mock("../core/config", async (original) => ({
  ...await original<typeof import("../core/config")>(),
  USE_MOCK_DATA: true,
}));
vi.mock("@app/api/apiServiceFacade", () => ({
  api: {
    calendar: { getBlockedDates: requests.blockedDates },
    appointments: { getAll: requests.appointments },
    geo: { detect: requests.geo },
  },
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("keeps demo storage sync without backend polling, event streams, or geo requests", () => {
  vi.useFakeTimers();
  const fetch = vi.spyOn(globalThis, "fetch");
  const dispatch = vi.fn();
  const eventSource = vi.fn();
  vi.stubGlobal("EventSource", eventSource);
  const container = document.createElement("div");
  const root = createRoot(container);
  const Harness = () => {
    useAppDataSync(INITIAL_STATE, dispatch);
    useAppTimezone("Asia/Kolkata", dispatch);
    return null;
  };

  try {
    act(() => root.render(<Harness />));
    act(() => {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
      vi.advanceTimersByTime(65000);
      window.dispatchEvent(new StorageEvent("storage", {
        key: STORAGE_KEYS.APPOINTMENTS,
        newValue: "[]",
      }));
    });
    expect(requests.blockedDates).not.toHaveBeenCalled();
    expect(requests.appointments).not.toHaveBeenCalled();
    expect(requests.geo).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(eventSource).not.toHaveBeenCalled();
    expect(dispatch).toHaveBeenCalledWith({ type: "SET_APPOINTMENTS", payload: [] });

    act(() => root.unmount());
    dispatch.mockClear();
    window.dispatchEvent(new StorageEvent("storage", {
      key: STORAGE_KEYS.APPOINTMENTS, newValue: "[]",
    }));
    expect(dispatch).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    container.remove();
  }
});
