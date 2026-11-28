// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VANILLA_DEFAULT_TENANT } from "../core/config/tenants/default";
import { getUserTimezone, getHospitalTimeInfo } from "../core/timezone";

const requests = vi.hoisted(() => ({
  getAvailability: vi.fn(), assignDoctor: vi.fn(), getAssignableDoctors: vi.fn(),
}));
vi.mock("@app/api/apiServiceFacade", () => ({ api: { appointments: requests } }));
vi.mock("@core/tenancy", () => ({
  useTenant: () => ({ tenant: {
    ...VANILLA_DEFAULT_TENANT, id: "clinic-a", doctors: [
      { ...VANILLA_DEFAULT_TENANT.doctor, id: "doctor-a", name: "Physician A" },
      { ...VANILLA_DEFAULT_TENANT.doctor, id: "doctor-b", name: "Physician B" },
    ],
  } }),
}));
vi.mock("@app/store", () => ({
  useScheduling: () => ({
    appointments: [],
    blockedDates: [],
    updateBlockedDate: vi.fn(),
    userTzInfo: getUserTimezone("Asia/Kolkata"),
    hospitalTimeInfo: getHospitalTimeInfo("Asia/Kolkata"),
  }),
}));
vi.mock("@shared/ui", async (original) => ({
  ...await original<typeof import("@shared/ui")>(),
  useToast: () => ({ error: vi.fn(), success: vi.fn() }),
}));
vi.mock("../domains/scheduling/components/CalendarMonthGrid", () => ({ CalendarMonthGrid: () => null }));

import { AppointmentBookingModal } from "../domains/scheduling/modals/AppointmentBookingModal";
import { AppointmentSlotPicker } from "../domains/scheduling/components/AppointmentSlotPicker";
import { CalendarTab } from "../domains/scheduling/pages/CalendarTab";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("multi-doctor booking wiring", () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    vi.clearAllMocks();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    requests.getAvailability.mockResolvedValue({ hospital_id: "clinic-a", slots: [
      { date: "2099-11-25", slot: "10:00", start_time: "2099-11-25T10:00:00+05:30",
        available_capacity: 1, available_doctor_ids: ["doctor-b"] },
    ] });
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  it("shows guest capacity even without private appointment data and queries the selected doctor", async () => {
    await act(async () => root.render(<AppointmentSlotPicker selectedDate="2099-11-25" selectedSlot=""
      selectedDoctor={null} onSelectSlot={vi.fn()} />));
    expect(requests.getAvailability).toHaveBeenCalledWith("clinic-a", "2099-11-24", undefined, expect.any(AbortSignal));
    const available = container.querySelectorAll<HTMLButtonElement>('button[type="button"]');
    expect(Array.from(available).some((button) => !button.disabled && button.textContent?.includes("10:00"))).toBe(true);
    await act(async () => root.render(<AppointmentSlotPicker selectedDate="2099-11-25" selectedSlot=""
      selectedDoctor={{ id: "doctor-b", name: "Physician B", is_active: true, specialties: [] }} onSelectSlot={vi.fn()} />));
    expect(requests.getAvailability).toHaveBeenLastCalledWith("clinic-a", "2099-11-24", "doctor-b", expect.any(AbortSignal));
  });

  it("does not fabricate available slots when the backend check fails", async () => {
    requests.getAvailability.mockRejectedValue(new Error("Scheduling unavailable [ref: request-test]"));
    await act(async () => root.render(<AppointmentSlotPicker selectedDate="2099-11-25" selectedSlot=""
      selectedDoctor={null} onSelectSlot={vi.fn()} />));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("request-test");
    expect(container.querySelectorAll('button[type="button"]').length).toBe(0);
  });

  it("requires reception to select a physician when the hospital has multiple doctors", async () => {
    await act(async () => root.render(<AppointmentBookingModal isOpen onClose={vi.fn()} onBookAppointment={vi.fn()} />));
    const doctor = Array.from(document.querySelectorAll<HTMLSelectElement>("select"))
      .find((select) => select.textContent?.includes("Physician B"))!;
    expect(doctor.value).toBe("");
    await act(async () => { doctor.value = "doctor-b"; doctor.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(requests.getAvailability.mock.calls.at(-1)?.[2]).toBe("doctor-b");
  });

  it("filters calendar blocks by doctor and sends the selected doctor's scope", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    await act(async () => root.render(<CalendarTab blockedDates={[
      { id: "block-a", hospitalId: "clinic-a", doctorId: "doctor-a", date: "2099-11-25", reason: "Physician A leave", type: "leave" },
      { id: "block-b", hospitalId: "clinic-a", doctorId: "doctor-b", date: "2099-11-25", reason: "Physician B leave", type: "leave" },
    ]} onBlockDate={save} onBlockDateRange={save} onUnblockDate={vi.fn()} />));
    const doctor = container.querySelector<HTMLSelectElement>('select[aria-label="Calendar to block"]')!;
    expect(doctor.value).toBe("doctor-a");
    expect(container.textContent).toContain("Physician A leave");
    expect(container.textContent).not.toContain("Physician B leave");
    await act(async () => { doctor.value = "doctor-b"; doctor.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(container.textContent).toContain("Physician B leave");
    expect(container.textContent).not.toContain("Physician A leave");
    await act(async () => container.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    expect(save).toHaveBeenCalledWith(expect.any(String), expect.any(String), "ooo",
      { allDay: true, hospitalId: "clinic-a", doctorId: "doctor-b" });
  });
});
