// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BookedAppointment } from "@core/types";

const requests = vi.hoisted(() => ({
  appointments: vi.fn(),
  blockedDates: vi.fn(),
  apiFetch: vi.fn(),
}));
vi.mock("../core/config", async (original) => ({
  ...await original<typeof import("../core/config")>(),
  USE_MOCK_DATA: false,
}));
vi.mock("@app/api/apiServiceFacade", () => ({
  api: {
    calendar: { getBlockedDates: requests.blockedDates },
    appointments: { getAll: requests.appointments },
  },
}));
vi.mock("../core/api/client/httpClient", async (original) => ({
  ...await original<typeof import("../core/api/client/httpClient")>(),
  apiFetch: requests.apiFetch,
}));

import { INITIAL_STATE } from "../app/store/appInitialState";
import {
  getInitialAppointments,
  getInitialBlockedDates,
  getInitialConsultationInvoices,
  getInitialVisitSummaries,
} from "../app/store/appInitialState";
import { STORAGE_KEYS } from "../core/config";
import { tokenStorage } from "../core/security/tokenStorage";
import { setSelectedTenantId } from "../core/tenancy/identity/tenantResolver";
import { appReducer } from "../app/store/appReducer";
import { useAppDataSync } from "../app/store/useAppLifecycle";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
  localStorage.clear();
  tokenStorage.clearToken();
  setSelectedTenantId(undefined);
});

describe("connected backend data synchronization", () => {
  it("does not request unrelated clinical and billing data for staff", async () => {
    const dispatch = vi.fn();
    const container = document.createElement("div");
    const root = createRoot(container);
    function Harness() {
      useAppDataSync({ ...INITIAL_STATE, authUser: {
        id: "staff-a", name: "Staff", initials: "S", email: "staff@example.test",
        role: "staff", hospital_id: "clinic-a", permissions: ["inventory.read"],
      } }, dispatch);
      return null;
    }
    try {
      await act(async () => root.render(<Harness />));
      expect(requests.blockedDates).not.toHaveBeenCalled();
      expect(requests.appointments).not.toHaveBeenCalled();
      expect(requests.apiFetch).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it("does not initialize real-data views from old demo browser records", () => {
    localStorage.setItem(STORAGE_KEYS.APPOINTMENTS, JSON.stringify([{ id: "demo-appointment" }]));
    localStorage.setItem(STORAGE_KEYS.BLOCKED_DATES, JSON.stringify([{ id: "demo-block", date: "2099-01-01" }]));
    localStorage.setItem(STORAGE_KEYS.CONSULTATION_INVOICES, JSON.stringify([{ id: "demo-invoice" }]));
    localStorage.setItem("ehr_visit_summaries", JSON.stringify({ "demo-patient": { visits: [] } }));
    expect(getInitialAppointments()).toEqual([]);
    expect(getInitialBlockedDates()).toEqual([]);
    expect(getInitialConsultationInvoices()).toEqual([]);
    expect(getInitialVisitSummaries()).toEqual({});
  });

  it("applies changed appointment fields even when status and schedule are unchanged", async () => {
    const appointment: BookedAppointment = {
      id: "appointment-a", patientId: "patient-a", patientName: "Synthetic Patient",
      patientPhone: "", date: "2099-01-01", time: "10:00", slot: "10:00",
      type: "In-Person Hospital Visit", chiefReason: "Initial reason", status: "Confirmed",
    };
    const updated = { ...appointment, chiefReason: "Updated reason", notes: "Updated notes" };
    requests.blockedDates.mockResolvedValue([]);
    requests.appointments.mockResolvedValue([updated]);
    requests.apiFetch.mockImplementation(async (path: string) =>
      path === "/consultation-invoices" ? [] : {},
    );
    const dispatch = vi.fn();
    const container = document.createElement("div");
    const root = createRoot(container);
    function Harness() {
      useAppDataSync({ ...INITIAL_STATE, appointments: [appointment] }, dispatch);
      return null;
    }
    try {
      await act(async () => root.render(<Harness />));
      expect(requests.appointments).toHaveBeenCalledOnce();
      expect(dispatch).toHaveBeenCalledWith({ type: "SET_APPOINTMENTS", payload: [updated] });
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it("ignores browser storage events when using the backend", async () => {
    requests.blockedDates.mockResolvedValue([]);
    requests.appointments.mockResolvedValue([]);
    requests.apiFetch.mockImplementation(async (path: string) =>
      path === "/consultation-invoices" ? [] : {},
    );
    const dispatch = vi.fn();
    const container = document.createElement("div");
    const root = createRoot(container);
    function Harness() { useAppDataSync(INITIAL_STATE, dispatch); return null; }
    try {
      await act(async () => root.render(<Harness />));
      dispatch.mockClear();
      act(() => window.dispatchEvent(new StorageEvent("storage", {
        key: STORAGE_KEYS.APPOINTMENTS,
        newValue: JSON.stringify([{ id: "demo-appointment" }]),
      })));
      expect(dispatch).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it("reports an appointment API failure without replacing data with an empty result", async () => {
    requests.blockedDates.mockResolvedValue([]);
    requests.appointments.mockRejectedValue(new Error("Backend unavailable"));
    requests.apiFetch.mockImplementation(async (path: string) =>
      path === "/consultation-invoices" ? [] : {},
    );
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const dispatch = vi.fn();
    const container = document.createElement("div");
    const root = createRoot(container);
    function Harness() { useAppDataSync(INITIAL_STATE, dispatch); return null; }
    try {
      await act(async () => root.render(<Harness />));
      expect(log).toHaveBeenCalledWith("Appointment synchronization failed.", expect.any(Error));
      expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: "SET_APPOINTMENTS" }));
    } finally {
      act(() => root.unmount());
      container.remove();
      log.mockRestore();
    }
  });

  it("discards a prior partner's response and refreshes after a partner switch", async () => {
    let resolveOld!: (value: unknown[]) => void;
    requests.blockedDates
      .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }))
      .mockResolvedValue([{ id: "clinic-b-block", date: "2099-01-02" }]);
    requests.appointments.mockResolvedValue([]);
    requests.apiFetch.mockImplementation(async (path: string) =>
      path === "/consultation-invoices" ? [] : {},
    );
    setSelectedTenantId("clinic-a");
    const dispatch = vi.fn();
    const container = document.createElement("div");
    const root = createRoot(container);
    function Harness() { useAppDataSync(INITIAL_STATE, dispatch); return null; }
    try {
      await act(async () => root.render(<Harness />));
      const oldSignal = requests.blockedDates.mock.calls[0][1] as AbortSignal;
      setSelectedTenantId("clinic-b");
      await act(async () => window.dispatchEvent(new Event("hospital_tenant_switched")));
      expect(oldSignal.aborted).toBe(true);
      await act(async () => resolveOld([{ id: "clinic-a-block", date: "2099-01-01" }]));
      expect(dispatch).toHaveBeenCalledWith({
        type: "SET_BLOCKED_DATES", payload: [{ id: "clinic-b-block", date: "2099-01-02" }],
      });
      expect(dispatch).not.toHaveBeenCalledWith({
        type: "SET_BLOCKED_DATES", payload: [{ id: "clinic-a-block", date: "2099-01-01" }],
      });
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it("does not let an older overlapping poll overwrite a newer response", async () => {
    let resolveOld!: (value: unknown[]) => void;
    requests.blockedDates.mockResolvedValue([]);
    requests.appointments
      .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }))
      .mockResolvedValue([{ id: "new-appointment" }]);
    requests.apiFetch.mockImplementation(async (path: string) =>
      path === "/consultation-invoices" ? [] : {},
    );
    const dispatch = vi.fn();
    const container = document.createElement("div");
    const root = createRoot(container);
    function Harness() { useAppDataSync(INITIAL_STATE, dispatch); return null; }
    try {
      await act(async () => root.render(<Harness />));
      await act(async () => window.dispatchEvent(new Event("focus")));
      await act(async () => resolveOld([{ id: "old-appointment" }]));
      expect(dispatch).toHaveBeenCalledWith({
        type: "SET_APPOINTMENTS", payload: [{ id: "new-appointment" }],
      });
      expect(dispatch).not.toHaveBeenCalledWith({
        type: "SET_APPOINTMENTS", payload: [{ id: "old-appointment" }],
      });
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it("clears connected synchronized records on logout", () => {
    const result = appReducer({
      ...INITIAL_STATE,
      appointments: [{ id: "old-appointment" } as BookedAppointment],
      blockedDates: [{ id: "old-block", date: "2099-01-01" }],
    }, { type: "LOGOUT" });
    expect(result.appointments).toEqual([]);
    expect(result.blockedDates).toEqual([]);
    expect(result.consultationInvoices).toEqual([]);
    expect(result.visitSummaries).toEqual({});
  });

  it("discards a response started with a previous session token", async () => {
    let resolveOld!: (value: unknown[]) => void;
    requests.blockedDates.mockImplementation(() => new Promise((resolve) => { resolveOld = resolve; }));
    tokenStorage.setToken("old-synthetic-token");
    const dispatch = vi.fn();
    const container = document.createElement("div");
    const root = createRoot(container);
    function Harness() { useAppDataSync(INITIAL_STATE, dispatch); return null; }
    try {
      await act(async () => root.render(<Harness />));
      tokenStorage.setToken("new-synthetic-token");
      await act(async () => resolveOld([{ id: "old-block", date: "2099-01-01" }]));
      expect(dispatch).not.toHaveBeenCalled();
      expect(requests.appointments).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });
});
