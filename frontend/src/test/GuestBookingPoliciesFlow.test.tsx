// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { VANILLA_DEFAULT_TENANT } from "../core/config/tenants/default";
import { getUserTimezone } from "../core/timezone";

const requests = vi.hoisted(() => ({ getBookingPolicies: vi.fn(), book: vi.fn(), checkContinuityPreference: vi.fn() }));
const session = vi.hoisted(() => ({ user: null as null | {
  id: string; name: string; email: string; phone: string; role: "patient";
} }));
vi.mock("../core/config", async (original) => ({
  ...await original<typeof import("../core/config")>(),
  USE_MOCK_DATA: false,
}));
vi.mock("@app/api/apiServiceFacade", () => ({ api: { appointments: requests } }));
vi.mock("@app/store", () => ({
  useAuth: () => ({ authUser: session.user }),
  useScheduling: () => ({ recordAppointment: vi.fn(), userTzInfo: getUserTimezone("Asia/Kolkata"), sessionHours: [] }),
}));
vi.mock("@core/tenancy", () => ({ useTenant: () => ({ tenant: { ...VANILLA_DEFAULT_TENANT, id: "clinic-a" } }) }));
vi.mock("../domains/scheduling/components/CalendarPicker", () => ({
  CalendarPicker: ({ onSelectDate }: { onSelectDate: (date: string) => void }) =>
    <button type="button" onClick={() => onSelectDate("2099-11-25")}>Select date</button>,
}));
vi.mock("../domains/scheduling/components", () => ({
  AppointmentSlotPicker: ({ onSelectSlot }: { onSelectSlot: (slot: string) => void }) =>
    <button type="button" onClick={() => onSelectSlot("10:00")}>Select slot</button>,
  PatientDetailsCard: ({ onNameChange, onEmailChange, onPhoneChange }: {
    onNameChange: (field: "firstName" | "lastName", value: string) => void;
    onEmailChange: (value: string) => void;
    onPhoneChange: (value: string) => void;
  }) => <button type="button" onClick={() => {
    onNameChange("firstName", "Synthetic");
    onNameChange("lastName", "Patient");
    onEmailChange("patient@example.com");
    onPhoneChange("+919845012345");
  }}>Enter details</button>,
  AppointmentConfirmationBanner: () => <div>Booked</div>,
  PatientDoctorContinuityBanner: () => null,
  AttendingDoctorCard: () => null,
  ConsultationScheduleGuide: () => null,
}));

import AppointmentsPage from "../domains/scheduling/pages/AppointmentsPage";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("guest appointment consent wiring", () => {
  it("submits accepted policy version and requires reacceptance after a change", async () => {
    window.scrollTo = vi.fn();
    requests.checkContinuityPreference.mockResolvedValue(null);
    requests.getBookingPolicies.mockResolvedValueOnce({
      hospital_id: "clinic-a", terms: "Original terms", privacy: "Original privacy", version: "original",
    }).mockResolvedValue({
      hospital_id: "clinic-a", terms: "Updated terms", privacy: "Updated privacy", version: "updated",
    });
    requests.book.mockRejectedValueOnce(Object.assign(new Error("Policies changed"), { status: 412 }))
      .mockResolvedValue({ appointment: { status: "Pending" } });
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await act(async () => root.render(<AppointmentsPage />));
      const click = async (label: string) => {
        const button = Array.from(container.querySelectorAll("button")).find((item) => item.textContent?.includes(label));
        expect(button).toBeDefined();
        await act(async () => button!.click());
      };
      await click("Enter details");
      await click("Select date");
      await click("Select slot");
      await act(async () => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
      expect(requests.book).not.toHaveBeenCalled();

      const accept = async () => {
        const details = container.querySelectorAll("details");
        const inputs = container.querySelectorAll<HTMLInputElement>('section input[type="checkbox"]');
        await act(async () => {
          details.forEach((detail) => { detail.open = true; detail.dispatchEvent(new Event("toggle")); });
        });
        await act(async () => inputs[0].click());
        await act(async () => inputs[1].click());
      };
      await accept();
      await act(async () => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
      expect(requests.book).toHaveBeenCalledWith(expect.objectContaining({
        policy_acceptance: expect.objectContaining({ version: "original", terms_accepted: true, privacy_accepted: true }),
      }));
      expect(container.textContent).toContain("Policies changed");
      expect(container.textContent).toContain("Updated terms");
      await act(async () => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
      expect(requests.book).toHaveBeenCalledTimes(1);
      await accept();
      await act(async () => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
      expect(requests.book).toHaveBeenLastCalledWith(expect.objectContaining({
        policy_acceptance: expect.objectContaining({ version: "updated" }),
      }));
      expect(container.textContent).toContain("Booked");
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it("uses a signed-in patient's previously accepted policies for the booking", async () => {
    session.user = { id: "patient-a", name: "Synthetic Patient", email: "patient@example.com", phone: "+919845012345", role: "patient" };
    requests.book.mockReset().mockResolvedValue({ appointment: { status: "Pending" } });
    requests.getBookingPolicies.mockReset().mockResolvedValue({
      hospital_id: "clinic-a", terms: "Terms", privacy: "Privacy", version: "accepted", already_accepted: true,
    });
    requests.checkContinuityPreference.mockResolvedValue(null);
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await act(async () => root.render(<AppointmentsPage />));
      const inputs = container.querySelectorAll<HTMLInputElement>('section input[type="checkbox"]');
      expect(Array.from(inputs).every((input) => input.checked)).toBe(true);
      for (const label of ["Select date", "Select slot"]) {
        const button = Array.from(container.querySelectorAll("button")).find((item) => item.textContent?.includes(label))!;
        await act(async () => button.click());
      }
      await act(async () => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
      expect(requests.book).toHaveBeenCalledWith(expect.objectContaining({
        policy_acceptance: { version: "accepted", terms_accepted: true, privacy_accepted: true },
      }));
      expect(container.textContent).toContain("Booked");
    } finally {
      act(() => root.unmount());
      container.remove();
      session.user = null;
    }
  });
});
