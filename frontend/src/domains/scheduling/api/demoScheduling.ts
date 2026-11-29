import { STORAGE_KEYS } from "../../../core/config";
import { getHospitalTenantById } from "../../../core/config/tenants";
import { MOCK_INITIAL_APPOINTMENTS, MOCK_BLOCKED_DATES } from "../../../mocks";
import type { BookedAppointment, BlockedCalendarDate, ContinuityPreferenceResponse, SchedulingAvailabilityResponse } from "@core/types";
import { getHospitalDateOperatingStatus } from "../model/schedulingEngine";
import type { BookingPolicies, BookingRequest, BookingResult } from "./schedulingService";

function getDemoTenant(id?: string) {
  const tenant = getHospitalTenantById(id);
  if (!id || tenant.id !== id) throw new Error("Select a registered demo clinic before booking.");
  return tenant;
}

function readAppointments(): BookedAppointment[] {
  const raw = localStorage.getItem(STORAGE_KEYS.APPOINTMENTS);
  if (!raw) return MOCK_INITIAL_APPOINTMENTS;
  const records = JSON.parse(raw);
  if (!Array.isArray(records)) throw new Error("Demo appointment storage is invalid. Reset demo data before booking.");
  return records;
}

function readBlocks(): BlockedCalendarDate[] {
  const raw = localStorage.getItem(STORAGE_KEYS.BLOCKED_DATES);
  if (!raw) return MOCK_BLOCKED_DATES;
  const records = JSON.parse(raw);
  if (!Array.isArray(records)) throw new Error("Demo calendar storage is invalid. Reset demo data before booking.");
  return records;
}

export const demoScheduling = {
  async getBookingPolicies(hospitalId: string): Promise<BookingPolicies> {
    getDemoTenant(hospitalId);
    return {
      hospital_id: hospitalId,
      version: "demo-v1",
      already_accepted: false,
      terms: "DEMO ONLY. Use synthetic patient details. This booking is a browser-only simulation, not a real appointment, payment, email, or calendar event.",
      privacy: "DEMO ONLY. Form details are saved in this browser for the walkthrough. Do not enter real patient information. These sample documents do not record real clinic policy consent.",
    };
  },
  async checkContinuityPreference(hospitalId?: string): Promise<ContinuityPreferenceResponse> {
    const tenant = getDemoTenant(hospitalId);
    return {
      is_returning_patient: false, status: "new_patient", case_transfer_required: false,
      message: "Demo booking: no real patient continuity lookup is performed.",
      hospital_doctors: (tenant.doctors?.length ? tenant.doctors : [tenant.doctor])
        .filter((doctor) => doctor.isActive !== false)
        .map((doctor) => ({
          id: doctor.id || `demo-doctor-${tenant.id}`, name: doctor.name,
          title: doctor.title, qualifications: doctor.qualifications,
          specialties: doctor.specialties || [], is_active: true, availability: doctor.availability,
        })),
    };
  },
  async getAvailability(hospitalId: string, date: string, doctorId?: string): Promise<SchedulingAvailabilityResponse> {
    const tenant = getDemoTenant(hospitalId);
    const start = new Date(`${date}T12:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(start.getTime()) || start.toISOString().slice(0, 10) !== date) {
      throw new Error("Choose a valid date for demo availability.");
    }
    const doctors = (tenant.doctors?.length ? tenant.doctors : [tenant.doctor])
      .filter((doctor) => doctor.isActive !== false && (!doctorId || doctor.id === doctorId));
    if (doctorId && !doctors.length) throw new Error("This physician is not available in the selected demo clinic.");
    const appointments = readAppointments().filter((appointment) =>
      appointment.hospitalId === hospitalId && appointment.status !== "Cancelled",
    );
    const blocks = readBlocks().filter((block) => block.hospitalId === hospitalId);
    const slots = new Map<string, SchedulingAvailabilityResponse["slots"][number]>();
    for (let offset = 0; offset < 3; offset++) {
      const day = new Date(start);
      day.setUTCDate(day.getUTCDate() + offset);
      const ymd = day.toISOString().slice(0, 10);
      for (const doctor of doctors) {
        const id = doctor.id || `demo-doctor-${hospitalId}`;
        const bookedSlots = appointments.filter((appointment) =>
          !appointment.doctorId || appointment.doctorId === id,
        ).map((appointment) => `${appointment.hospitalDate || appointment.date}_${appointment.hospitalSlot || appointment.slot}`);
        const status = getHospitalDateOperatingStatus(
          ymd, tenant.hours?.timezone || "Asia/Kolkata", bookedSlots, blocks, tenant.hours, doctor,
        );
        for (const candidate of status.slots.filter((slot) => slot.hospitalDateYMD === ymd)) {
          const key = candidate.slotKey;
          const slot = slots.get(key) || {
            date: ymd, slot: candidate.hospitalSlot24, start_time: candidate.isoTimestamp,
            available_doctor_ids: [], available_capacity: 0,
          };
          if (!candidate.disabled) {
            slot.available_doctor_ids.push(id);
            slot.available_capacity++;
          }
          slots.set(key, slot);
        }
      }
    }
    return { hospital_id: hospitalId, slots: [...slots.values()] };
  },
  async book(payload: BookingRequest): Promise<BookingResult> {
    const tenant = getDemoTenant(payload.hospital_id);
    if (payload.policy_acceptance && (payload.policy_acceptance.version !== "demo-v1" ||
        !payload.policy_acceptance.terms_accepted || !payload.policy_acceptance.privacy_accepted)) {
      throw new Error("Review and accept both sample booking policies.");
    }
    if (!payload.hospital_date || !payload.hospital_slot) throw new Error("Select a demo consultation slot.");
    const availability = await demoScheduling.getAvailability(tenant.id, payload.hospital_date, payload.doctor_id);
    const slot = availability.slots.find((candidate) =>
      candidate.date === payload.hospital_date && candidate.slot === payload.hospital_slot,
    );
    if (!slot?.available_capacity) throw new Error("This demo slot is no longer available. Choose another time.");
    const doctorId = payload.doctor_id || slot.available_doctor_ids[0];
    if (readAppointments().some((appointment) =>
      appointment.hospitalId === tenant.id && appointment.status !== "Cancelled" &&
      (appointment.hospitalDate || appointment.date) === payload.hospital_date &&
      (appointment.hospitalSlot || appointment.slot) === payload.hospital_slot &&
      (!appointment.doctorId || appointment.doctorId === doctorId),
    )) {
      throw new Error("This demo slot is no longer available. Choose another time.");
    }
    const doctor = (tenant.doctors?.length ? tenant.doctors : [tenant.doctor])
      .find((candidate) => (candidate.id || `demo-doctor-${tenant.id}`) === doctorId);
    const appointment: BookedAppointment = {
      id: `demo-${crypto.randomUUID()}`, patientId: payload.patient_id || `demo-patient-${tenant.id}`,
      patientName: payload.user_name, patientPhone: payload.user_phone || payload.phone || "",
      patientEmail: payload.user_email,
      date: payload.user_date || payload.hospital_date, time: payload.user_time || payload.hospital_slot,
      slot: payload.hospital_slot, hospitalDate: payload.hospital_date, hospitalSlot: payload.hospital_slot,
      timeZone: payload.user_timezone, hospitalId: tenant.id, doctorId, doctorName: doctor?.name,
      type: payload.consultation_type === "Online Tele-Consultation" ? "Online Tele-Consultation" : "In-Person Hospital Visit",
      chiefReason: "Synthetic booking demonstration", notes: "DEMO ONLY: browser storage, no real booking or deliveries.",
      status: payload.doctor_id ? "Confirmed" : "Pending", createdAt: new Date().toISOString(),
    };
    localStorage.setItem(STORAGE_KEYS.APPOINTMENTS, JSON.stringify([appointment, ...readAppointments()]));
    return {
      status: "demo", message: "Demo booking saved in this browser only.", appointment,
      email_delivery: { success: false, status: "Demo only — not sent" },
      calendar_event: { success: false, status: "Demo only — no event created" },
    };
  },
};
