// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AGASTYA_TENANT } from "../core/config/tenants/agastya";
import { getUserTimezone, getHospitalTimeInfo, getMappedSessionHours } from "../core/timezone";
import { schedulingService } from "../domains/scheduling/api/schedulingService";
import { STORAGE_KEYS } from "../core/config";
import AppointmentsPage from "../domains/scheduling/pages/AppointmentsPage";

const demo = vi.hoisted(() => ({ record: vi.fn() }));
vi.mock("@app/store", () => ({
  useAuth: () => ({ authUser: null, login: vi.fn() }),
  useScheduling: () => ({
    recordAppointment: demo.record, blockedDates: [], appointments: [],
    userTzInfo: getUserTimezone("Asia/Kolkata"),
    hospitalTimeInfo: getHospitalTimeInfo("Asia/Kolkata"),
    sessionHours: getMappedSessionHours(undefined, "Asia/Kolkata"),
  }),
}));
vi.mock("@core/tenancy", () => ({
  useTenant: () => ({ tenant: AGASTYA_TENANT }),
}));
vi.mock("../core/config", async (original) => ({
  ...await original<typeof import("../core/config")>(),
  USE_MOCK_DATA: true,
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2099-11-24T00:00:00Z"));
  localStorage.clear();
  demo.record.mockReset();
  window.scrollTo = vi.fn();
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); localStorage.clear(); });

it("uses the real calendar, form, policies and confirmation with no network requests in demo mode", async () => {
  const fetch = vi.spyOn(globalThis, "fetch");
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<AppointmentsPage />));
    expect(container.querySelector("#appointment-form")).not.toBeNull();
    expect(container.querySelector("#firstName")).not.toBeNull();
    expect(container.textContent).toContain("Demo simulation");
    const fill = async (id: string, value: string) => {
      const input = container.querySelector<HTMLInputElement>(`#${id}`)!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    await fill("firstName", "Synthetic");
    await fill("lastName", "Patient");
    await fill("email", "synthetic@example.test");
    await fill("phone", "9845012345");
    await act(async () => container.querySelector<HTMLButtonElement>("#cal-day-2099-11-25")!.click());
    await act(async () => container.querySelector<HTMLButtonElement>("#slot-1030")!.click());
    const submit = () => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await act(async () => { submit(); });
    expect(demo.record).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Please review and accept both booking policies");
    await act(async () => {
      container.querySelectorAll("details").forEach((detail) => {
        detail.open = true;
        detail.dispatchEvent(new Event("toggle"));
      });
    });
    for (const checkbox of container.querySelectorAll<HTMLInputElement>('section input[type="checkbox"]')) {
      await act(async () => checkbox.click());
    }
    await act(async () => { submit(); });
    expect(container.textContent).not.toContain("Please review and accept both booking policies");
    expect(demo.record).toHaveBeenCalledOnce();
    expect(container.textContent).toContain("Demo Booking Saved");
    expect(container.textContent).toContain("not sent");
    expect(container.textContent).not.toContain("Google Calendar Sync Active");
    expect(container.textContent).not.toContain("Activate Patient Portal Profile");
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.APPOINTMENTS)!)[0];
    expect(saved.hospitalId).toBe("agastya");
    expect(saved.id).toMatch(/^demo-/);
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});

it("rejects duplicate bookings and other clinic doctors using the same scheduling service", async () => {
  const fetch = vi.spyOn(globalThis, "fetch");
  const availability = await schedulingService.appointments.getAvailability("agastya", "2099-11-25");
  const slot = availability.slots.find((candidate) => candidate.available_capacity > 0)!;
  const request = {
    user_name: "Synthetic Patient", user_email: "synthetic@example.test", hospital_id: "agastya",
    hospital_date: slot.date, hospital_slot: slot.slot, start_time: slot.start_time,
    end_time: new Date(new Date(slot.start_time).getTime() + 15 * 60000).toISOString(),
  };
  await schedulingService.appointments.book(request);
  await expect(schedulingService.appointments.book(request)).rejects.toThrow("no longer available");
  await expect(schedulingService.appointments.getAvailability("agastya", "2099-11-25", "other-clinic-doctor"))
    .rejects.toThrow("selected demo clinic");
  expect(fetch).not.toHaveBeenCalled();
});
