// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BookedAppointment } from "@core/types";

const mocks = vi.hoisted(() => ({ mockMode: false, updateStatus: vi.fn() }));
vi.mock("../core/config", async (original) => ({
  ...await original<typeof import("../core/config")>(),
  get USE_MOCK_DATA() { return mocks.mockMode; },
}));
vi.mock("@app/api/apiServiceFacade", () => ({
  api: {
    geo: { detect: vi.fn().mockResolvedValue(null) },
    appointments: { updateStatus: mocks.updateStatus },
  },
}));

import { AppProvider, useApp } from "../app/store/AppContext";
import { OverviewTab } from "../app/admin/OverviewTab";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const appointment: BookedAppointment = {
  id: "appointment-a", patientId: "patient-a", patientName: "Synthetic Patient",
  firstName: "Synthetic", patientPhone: "", date: "2099-01-01", time: "10:00",
  slot: "10:00", type: "In-Person Hospital Visit", chiefReason: "Demo", status: "Confirmed",
};

afterEach(() => {
  mocks.mockMode = false;
  mocks.updateStatus.mockReset();
  localStorage.clear();
});

describe("appointment cancellation", () => {
  it("only updates connected state after one successful server request", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    let app: ReturnType<typeof useApp> | undefined;
    function Consumer() { app = useApp(); return null; }
    try {
      await act(async () => root.render(<AppProvider><Consumer /></AppProvider>));
      if (!app) throw new Error("App context was not provided");
      act(() => app!.recordAppointment(appointment));
      mocks.updateStatus.mockRejectedValueOnce(new Error("Server unavailable"))
        .mockResolvedValueOnce({ ...appointment, status: "Cancelled" });
      await act(async () => {
        await expect(app!.cancelAppointment(appointment.id)).rejects.toThrow("Server unavailable");
      });
      expect(app.state.appointments.find((item) => item.id === appointment.id)?.status).toBe("Confirmed");
      await act(async () => app!.cancelAppointment(appointment.id));
      expect(mocks.updateStatus).toHaveBeenCalledTimes(2);
      expect(mocks.updateStatus).toHaveBeenLastCalledWith(appointment.id, "Cancelled");
      expect(app.state.appointments.find((item) => item.id === appointment.id)?.status).toBe("Cancelled");
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it("keeps browser-only demo cancellation local", async () => {
    mocks.mockMode = true;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    let app: ReturnType<typeof useApp> | undefined;
    function Consumer() { app = useApp(); return null; }
    try {
      await act(async () => root.render(<AppProvider><Consumer /></AppProvider>));
      if (!app) throw new Error("App context was not provided");
      act(() => app!.recordAppointment(appointment));
      await act(async () => app!.cancelAppointment(appointment.id));
      expect(app.state.appointments.find((item) => item.id === appointment.id)?.status).toBe("Cancelled");
      expect(mocks.updateStatus).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it("shows a consultation status failure without navigating as if it succeeded", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const setTab = vi.fn();
    const start = vi.fn()
      .mockRejectedValueOnce(new Error("Appointment status changes require durable storage."))
      .mockResolvedValueOnce(undefined);
    try {
      await act(async () => root.render(<OverviewTab
        appointments={[{ ...appointment, date: "Today" }]} patientList={[]} inventory={[]}
        pharmacyOrders={[]} blockedDates={[]} todoList={[]} visitSummaries={{}}
        todayYMD="2099-01-01" formattedDate="Today"
        onSetActiveTab={setTab} onOpenUploadForPatient={vi.fn()} onOpenBatchModalWithLowStock={vi.fn()}
        onOpenCreatePOModal={vi.fn()} onOpenRequisitionBatchSingle={vi.fn()} onStartConsultation={start}
        onOpenVoiceStudioForUser={vi.fn()} onToggleTodo={vi.fn()} onAddTodo={vi.fn()}
        onDeleteTodo={vi.fn()} onSelectPatientInEhr={vi.fn()}
      />));
      const startButton = Array.from(container.querySelectorAll("button")).find((button) =>
        button.textContent?.includes("Start Consultation"),
      );
      if (!startButton) throw new Error("Consultation action was not rendered.");
      await act(async () => startButton.click());
      expect(container.querySelector('[role="alert"]')?.textContent).toContain("require durable storage");
      expect(setTab).not.toHaveBeenCalled();
      await act(async () => startButton.click());
      expect(setTab).toHaveBeenCalledWith("appointments");
      expect(container.querySelector('[role="alert"]')).toBeNull();
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });
});
