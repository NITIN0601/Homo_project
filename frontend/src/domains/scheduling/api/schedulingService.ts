import { apiFetch, USE } from "../../../core/api/client/httpClient";
import type { BookedAppointment, BlockedCalendarDate, ContinuityPreferenceResponse, SchedulingAvailabilityResponse } from "@core/types";
import { getSelectedTenantId } from "../../../core/tenancy/identity/tenantResolver";
import { USE_MOCK_DATA } from "../../../core/config";
import { demoScheduling } from "./demoScheduling";

export interface BookingPolicies {
  hospital_id: string;
  terms: string;
  privacy: string;
  version: string;
  already_accepted: boolean;
}

export interface BookingPolicyAcceptance {
  version: string;
  terms_accepted: boolean;
  privacy_accepted: boolean;
}

export interface BookingRequest {
  user_email: string;
  user_name: string;
  start_time: string;
  end_time: string;
  summary?: string;
  description?: string;
  user_phone?: string;
  phone?: string;
  patient_id?: string;
  hospital_id?: string;
  doctor_id?: string;
  calendar_id?: string;
  continuity_status?: string;
  hospital_date?: string;
  hospital_slot?: string;
  user_date?: string;
  user_time?: string;
  user_timezone?: string;
  consultation_type?: string;
  policy_acceptance?: BookingPolicyAcceptance;
}

export interface BookingResult {
  status: string;
  message: string;
  appointment: BookedAppointment;
  calendar_event?: Record<string, unknown>;
  email_delivery?: Record<string, unknown>;
}

export const schedulingService = {
  appointments: {
    getBookingPolicies: (hospitalId: string, signal?: AbortSignal) =>
      USE_MOCK_DATA ? demoScheduling.getBookingPolicies(hospitalId) :
      apiFetch<BookingPolicies>(`/hospitals/${encodeURIComponent(hospitalId)}/booking-policies`, {
        signal, cache: "no-store",
      }),
    getAll: async (): Promise<BookedAppointment[]> => {
      const appointments: BookedAppointment[] = [];
      let offset = 0;
      while (true) {
        const page = await apiFetch<BookedAppointment[]>(`/appointments?limit=200&offset=${offset}`);
        appointments.push(...page);
        if (page.length < 200) return appointments;
        offset += page.length;
      }
    },
    book: async (payload: BookingRequest): Promise<BookingResult> => {
        if (USE_MOCK_DATA) return demoScheduling.book(payload);
        return apiFetch<BookingResult>("/book-appointment", {
          method: "POST",
          body: JSON.stringify(payload),
        });
    },
    save: async (appointment: BookedAppointment) => {
        return apiFetch<BookedAppointment>("/appointments", {
          method: "POST",
          body: JSON.stringify(appointment),
        });
    },
    updateStatus: async (id: string, status: BookedAppointment["status"]) => {
        return apiFetch<BookedAppointment>(`/appointments/${encodeURIComponent(id)}/status`, {
          method: "PUT",
          body: JSON.stringify({ status }),
        });
    },
    assignDoctor: (id: string, doctorId: string) =>
      apiFetch<BookedAppointment>(`/appointments/${encodeURIComponent(id)}/doctor`, {
        method: "PUT", body: JSON.stringify({ doctor_id: doctorId }),
      }),
    getAssignableDoctors: (id: string) =>
      apiFetch<SchedulingAvailabilityResponse["slots"][number]>(`/appointments/${encodeURIComponent(id)}/available-doctors`),
    getAvailability: (hospitalId: string, date: string, doctorId?: string, signal?: AbortSignal) => {
      if (USE_MOCK_DATA) return demoScheduling.getAvailability(hospitalId, date, doctorId);
      const params = new URLSearchParams({ hospital_id: hospitalId, date, days: "3",
        ...(doctorId ? { doctor_id: doctorId } : {}) });
      return apiFetch<SchedulingAvailabilityResponse>(`/scheduling/availability?${params}`, { signal });
    },
    checkContinuityPreference: async (
      hospitalId?: string,
      identifier?: string,
      date?: string,
      slot?: string
    ): Promise<ContinuityPreferenceResponse | null> => {
        if (USE_MOCK_DATA) return demoScheduling.checkContinuityPreference(hospitalId);
        const params = new URLSearchParams({
          identifier: identifier || "",
          ...(hospitalId ? { hospital_id: hospitalId } : {}),
          ...(date ? { date } : {}),
          ...(slot ? { slot } : {}),
        });
        return apiFetch<ContinuityPreferenceResponse>(
          `/scheduling/continuity-preference?${params.toString()}`
        );
    },
  },
  calendar: {
    getBlockedDates: (hospitalId = getSelectedTenantId()) =>
      apiFetch<BlockedCalendarDate[]>(`/blocked-dates${hospitalId ? `?hospital_id=${encodeURIComponent(hospitalId)}` : ""}`),
    saveBlockedDates: (dates: BlockedCalendarDate[]) =>
      apiFetch<BlockedCalendarDate[]>("/blocked-dates", {
        method: "POST", body: JSON.stringify(dates),
      }),
    deleteBlockedDate: (id: string) =>
      apiFetch<BlockedCalendarDate[]>(`/blocked-dates/${encodeURIComponent(id)}`, { method: "DELETE" }),
    updateBlockedDate: (id: string, updates: { reason: string; type: BlockedCalendarDate["type"] }) =>
      apiFetch<BlockedCalendarDate[]>(`/blocked-dates/${encodeURIComponent(id)}`, {
        method: "PATCH", body: JSON.stringify(updates),
      }),
  },
  hospitals: {
    getFeatures: async (hospitalId: string) => {
      if (USE) return apiFetch<{ hospital_id: string; features: Record<string, boolean>; updated_at?: string }>(`/hospitals/${hospitalId}/features`);
      return { hospital_id: hospitalId, features: {} };
    },
    updateFeatures: async (hospitalId: string, features: Record<string, boolean>) => {
      if (USE) {
        return apiFetch<{ status: string; hospital_id: string; features: Record<string, boolean> }>(`/hospitals/${hospitalId}/features`, {
          method: "PATCH",
          body: JSON.stringify(features),
        });
      }
      return { status: "updated", hospital_id: hospitalId, features };
    },
  },
};

export default schedulingService;
