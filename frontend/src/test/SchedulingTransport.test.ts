// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { schedulingService } from "../domains/scheduling/api/schedulingService";

afterEach(() => vi.restoreAllMocks());

describe("scheduling transport", () => {
  it("propagates booking conflicts instead of returning a success-shaped fallback", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(
      JSON.stringify({ detail: "No available doctor capacity." }), { status: 409 },
    ));
    await expect(schedulingService.appointments.book({
      user_email: "patient@example.test", user_name: "Synthetic Patient",
      hospital_id: "clinic-a", doctor_id: "doctor-b",
      start_time: "2099-11-25T10:00:00+05:30", end_time: "2099-11-25T10:30:00+05:30",
    })).rejects.toThrow("No available doctor capacity");
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[0][0]).toContain("/api/v1/book-appointment");
  });

  it("uses the scoped assignment endpoint and returns the server record", async () => {
    const record = { id: "appointment-a", hospitalId: "clinic-a", doctorId: "doctor-b", status: "Confirmed" };
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(record)));
    expect(await schedulingService.appointments.assignDoctor("appointment-a", "doctor-b")).toEqual(record);
    expect(fetch.mock.calls[0][0]).toContain("/appointments/appointment-a/doctor");
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual({ doctor_id: "doctor-b" });
  });

  it("propagates calendar conflicts and deletes only the requested block", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(
      JSON.stringify({ detail: "Reschedule conflicting appointments before blocking." }), { status: 409 },
    )).mockResolvedValueOnce(new Response(JSON.stringify([])));
    await expect(schedulingService.calendar.saveBlockedDates([{
      id: "block-a", hospitalId: "clinic-a", doctorId: "doctor-a", date: "2099-11-25",
      reason: "Synthetic leave", type: "leave", createdAt: "2099-11-01",
    }])).rejects.toThrow("Reschedule conflicting");
    expect(fetch.mock.calls[0][0]).toContain("/api/v1/blocked-dates");
    await schedulingService.calendar.deleteBlockedDate("block-a");
    expect(fetch.mock.calls[1][0]).toContain("/api/v1/blocked-dates/block-a");
    expect(fetch.mock.calls[1][1]?.method).toBe("DELETE");
  });
});
