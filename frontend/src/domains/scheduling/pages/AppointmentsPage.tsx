import React, { useState, useCallback, useEffect, useMemo, useRef } from "react";
import { useAuth, useScheduling } from "@app/store";
import { useTenant } from "@core/tenancy";
import { CalendarPicker } from "../components/CalendarPicker";
import { Button, Badge, Card, Textarea } from "../../../shared/ui";
import {
  HOSPITAL,
  MORNING_SLOTS,
  EVENING_SLOTS,
  ALL_TIME_SLOTS,
  USE_MOCK_DATA,
} from "../../../core/config";
import { api } from "@app/api/apiServiceFacade";
import {
  validateFullName,
  validateEmail,
  validatePhone,
  VALIDATION_MESSAGES,
} from "../../../shared/utils/validation";
import {
  isSlotPassed,
  isUserSlotPassed,
  getTimezoneOffsetString,
  type LocalizedUserSlot,
} from "../../../core/timezone";
import { splitFullName } from "../../../shared/utils/format";
import type {
  AppointmentFormValues,
  AppointmentFormErrors,
  AppointmentPayload,
  BookedAppointment,
  ContinuityPreferenceResponse,
  DoctorSummary,
} from "@core/types";
import {
  AppointmentSlotPicker,
  AppointmentConfirmationBanner,
  PatientDoctorContinuityBanner,
  AttendingDoctorCard,
  ConsultationScheduleGuide,
  PatientDetailsCard,
} from "../components";
import { DashboardErrorBoundary } from "../../../app/error/DashboardErrorBoundary";
import { BookingPolicies } from "../components/BookingPolicies";
import type { BookingPolicyAcceptance } from "../api/schedulingService";

// ─── Time slots (Imported from Central Config SSOT) ──────────────────────────
export { MORNING_SLOTS, EVENING_SLOTS, ALL_TIME_SLOTS };

// ─── Helpers ──────────────────────────────────────────────────────────────────
export function toISO(date: string, time: string, timezone: string = "Asia/Kolkata"): string {
  const rawOffset = getTimezoneOffsetString(timezone);
  const offset = rawOffset.replace(/^UTC/, "") || "+00:00";
  return `${date}T${time}:00${offset === "+00:00" ? "Z" : offset}`;
}

function addMinutes(time: string, mins: number): string {
  const [h, m] = time.split(":").map(Number);
  const total = h * 60 + m + mins;
  return `${String(Math.floor(total / 60)).padStart(2,"0")}:${String(total % 60).padStart(2,"0")}`;
}

// ─── Validation ───────────────────────────────────────────────────────────────
function validate(
  v: AppointmentFormValues,
  isSlotBookedFn?: (date: string, slot: string) => boolean,
  isSlotBlockedFn?: (date: string, slot: string) => any
): AppointmentFormErrors {
  const e: AppointmentFormErrors = {};

  if (!v.firstName || !v.firstName.trim()) {
    e.firstName = "First name is required.";
  } else if (v.firstName.trim().length < 2) {
    e.firstName = "First name must be at least 2 characters.";
  }

  if (!v.lastName || !v.lastName.trim()) {
    e.lastName = "Last name is required.";
  } else if (v.lastName.trim().length < 2) {
    e.lastName = "Last name must be at least 2 characters.";
  }

  const combinedName =
    [v.firstName, v.middleName, v.lastName].filter(Boolean).join(" ").trim() || v.name;
  const nameVal = validateFullName(combinedName);
  if (!nameVal.isValid && !e.firstName && !e.lastName) e.name = nameVal.error;

  const emailVal = validateEmail(v.email);
  if (!emailVal.isValid) e.email = emailVal.error;

  const phoneVal = validatePhone(v.phone);
  if (!phoneVal.isValid) e.phone = phoneVal.error;
  if (!v.selectedDate) e.selectedDate = VALIDATION_MESSAGES.DATE_REQUIRED;
  if (!v.selectedSlot || !/^\d{2}:\d{2}$/.test(v.selectedSlot)) {
    e.selectedSlot = VALIDATION_MESSAGES.SLOT_REQUIRED;
  }

  if (isSlotBookedFn && v.selectedDate && v.selectedSlot && isSlotBookedFn(v.selectedDate, v.selectedSlot)) {
    e.selectedSlot = "This slot is already reserved by another patient. Please choose another available slot.";
  }
  if (isSlotBlockedFn && v.selectedDate && v.selectedSlot) {
    const blk = isSlotBlockedFn(v.selectedDate, v.selectedSlot);
    if (blk) {
      e.selectedSlot = typeof blk === "object" && blk?.reason
        ? `Doctor is unavailable during this slot: ${blk.reason}. Please select another time.`
        : "Doctor is unavailable during this time slot. Please choose another slot.";
    }
  }

  return e;
}

const AppointmentsPage: React.FC = () => {
  const { authUser } = useAuth();
  const { recordAppointment, userTzInfo, sessionHours } = useScheduling();
  const { tenant } = useTenant();

  useEffect(() => {
    try {
      window.scrollTo({ top: 0, left: 0, behavior: "smooth" });
    } catch {
      window.scrollTo(0, 0);
    }
  }, []);

  const initialNames = useMemo(() => splitFullName(authUser?.name ?? ""), [authUser?.name]);

  const INITIAL: AppointmentFormValues = {
    name:             authUser?.name  ?? "",
    firstName:        initialNames.firstName,
    middleName:       initialNames.middleName,
    lastName:         initialNames.lastName,
    email:            authUser?.email ?? "",
    phone:            authUser?.phone ?? "",
    selectedDate:     "",
    selectedSlot:     "",
    syncToPatientCal: true,
    notes:            "",
  };

  const [form, setForm] = useState<AppointmentFormValues>(INITIAL);
  const [errors, setErrors] = useState<AppointmentFormErrors>({});
  const [loading, setLoading] = useState(false);
  const [confirmed, setConfirmed] = useState<AppointmentPayload | null>(null);
  const [policyAcceptance, setPolicyAcceptance] = useState<(BookingPolicyAcceptance & { hospital_id: string; user_id: string }) | null>(null);
  const [policyReload, setPolicyReload] = useState(0);
  const [policyError, setPolicyError] = useState("");
  const policyUserId = authUser?.id || "";
  const requiresPolicies = !authUser || authUser.role === "patient";
  const handlePolicyChange = useCallback((acceptance: (BookingPolicyAcceptance & { hospital_id: string }) | null) => {
    setPolicyAcceptance(acceptance ? { ...acceptance, user_id: policyUserId } : null);
  }, [policyUserId]);

  const [continuity, setContinuity] = useState<ContinuityPreferenceResponse | null>(null);
  const [continuityLoading, setContinuityLoading] = useState(false);
  const [selectedDoctor, setSelectedDoctor] = useState<DoctorSummary | null>(null);
  const [selectedLocalizedSlot, setSelectedLocalizedSlot] = useState<LocalizedUserSlot | null>(null);
  const doctorChoiceMade = useRef(false);
  useEffect(() => {
    doctorChoiceMade.current = false;
    setSelectedDoctor(null);
    setSelectedLocalizedSlot(null);
    setForm((previous) => ({ ...previous, selectedDate: "", selectedSlot: "" }));
  }, [tenant.id, authUser?.id]);

  const activeDoctor = useMemo(() => {
    return selectedDoctor
      ? {
          id: selectedDoctor.id,
          name: selectedDoctor.name,
          title: selectedDoctor.title || "Consulting Physician",
          qualifications: selectedDoctor.qualifications || "",
          regNo: tenant.doctors?.find((d) => d.id === selectedDoctor.id)?.regNo || "",
          experienceYears: tenant.doctors?.find((d) => d.id === selectedDoctor.id)?.experienceYears || 0,
          specialties: selectedDoctor.specialties || tenant.doctor.specialties,
          aboutText: tenant.doctor.aboutText,
          consultationFee: selectedDoctor.consultation_fee ?? tenant.doctors?.find((d) => d.id === selectedDoctor.id)?.consultationFee,
          availability: selectedDoctor.availability,
        }
      : tenant.doctor;
  }, [selectedDoctor, tenant.doctor]);

  useEffect(() => {
    const ident = authUser?.email || form.email.trim() || form.phone.trim() || "";

    let isSubscribed = true;
    const controller = new AbortController();
    const fetchContinuity = async () => {
      setContinuityLoading(true);
      try {
        const res = await api.appointments.checkContinuityPreference(
          tenant.id,
          ident,
          form.selectedDate || undefined,
          form.selectedSlot || undefined
        );
        if (isSubscribed && res) {
          setContinuity(res);
          if (!selectedDoctor && !doctorChoiceMade.current) {
            if (res.status === "doctor_inactive" && res.recommended_alternate) {
              setSelectedDoctor(res.recommended_alternate);
            } else if (res.is_returning_patient && res.preferred_doctor) {
              setSelectedDoctor(res.preferred_doctor);
            }
          }
        }
      } catch (error) {
        if (isSubscribed) setErrors((previous) => ({
          ...previous, selectedSlot: error instanceof Error ? error.message : "Doctor preference could not be loaded.",
        }));
      } finally {
        if (isSubscribed) setContinuityLoading(false);
      }
    };

    const timer = setTimeout(fetchContinuity, 350);
    return () => {
      isSubscribed = false;
      controller.abort();
      clearTimeout(timer);
    };
  }, [form.email, form.phone, form.selectedDate, form.selectedSlot, tenant.id, authUser]);

  useEffect(() => {
    if (authUser) {
      const names = splitFullName(authUser.name || "");
      setForm((p) => ({
        ...p,
        name: authUser.name || p.name,
        firstName: names.firstName || p.firstName || "",
        middleName: names.middleName || p.middleName || "",
        lastName: names.lastName || p.lastName || "",
        email: authUser.email || p.email,
        phone: authUser.phone || p.phone,
      }));
    }
  }, [authUser]);

  const update = useCallback(
    <K extends keyof AppointmentFormValues>(k: K, v: AppointmentFormValues[K]) => {
      setForm((p) => ({ ...p, [k]: v }));
      setErrors((p) => ({ ...p, [k]: undefined }));
    },
    []
  );

  const handleNameChange = useCallback(
    (field: "firstName" | "middleName" | "lastName", val: string) => {
      setForm((prev) => {
        const updated = { ...prev, [field]: val };
        const combined = [updated.firstName, updated.middleName, updated.lastName]
          .filter(Boolean)
          .join(" ")
          .trim();
        return { ...updated, name: combined };
      });
      setErrors((prev) => ({ ...prev, [field]: undefined, name: undefined }));
    },
    []
  );

  const handleEmailBlur = useCallback(() => {
    if (!form.email || !form.email.trim()) {
      setErrors((prev) => ({ ...prev, email: VALIDATION_MESSAGES.EMAIL_INVALID }));
    } else {
      const res = validateEmail(form.email);
      if (!res.isValid) {
        setErrors((prev) => ({ ...prev, email: res.error }));
      } else {
        setErrors((prev) => ({ ...prev, email: undefined }));
      }
    }
  }, [form.email]);

  const handleSelectSlot = useCallback(
    (s: string, localizedSlot?: LocalizedUserSlot) => {
      update("selectedSlot", s);
      setSelectedLocalizedSlot(localizedSlot || null);
    },
    [update]
  );
  const selectDoctor = (doctor: DoctorSummary | null) => {
    doctorChoiceMade.current = true;
    setSelectedDoctor(doctor);
    update("selectedSlot", "");
    setSelectedLocalizedSlot(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (requiresPolicies && (!policyAcceptance || policyAcceptance.hospital_id !== tenant.id || policyAcceptance.user_id !== policyUserId)) {
      setPolicyError("Please review and accept both booking policies.");
      return;
    }
    setPolicyError("");
    const errs = validate(form);
    if (Object.keys(errs).length) {
      setErrors(errs);
      document.getElementById(Object.keys(errs)[0])?.focus();
      return;
    }

    if (selectedLocalizedSlot) {
      if (isUserSlotPassed(selectedLocalizedSlot.isoTimestamp)) {
        setErrors({
          selectedSlot: `The ${selectedLocalizedSlot.userTime12} consultation slot has elapsed. Please select an upcoming slot.`,
        });
        return;
      }

    } else if (isSlotPassed(form.selectedDate, form.selectedSlot)) {
      setErrors({
        selectedSlot: "The selected consultation slot has elapsed. Please select an upcoming slot.",
      });
      return;
    }

    setLoading(true);

    const userTz = userTzInfo;
    const isOverseasPatient = !userTz.isHospitalTimezone;

    const chosenDoctorName = selectedDoctor?.name || "Reception assignment pending";
    const chosenDoctorId = selectedDoctor?.id;
    const contStatus = continuity?.status === "preferred_doctor_available"
      ? "Continuing Care"
      : (continuity?.status === "doctor_inactive"
          ? `Transferred from ${continuity.previous_doctor_name}`
          : (continuity?.previous_doctor_name ? `Alternate for ${continuity.previous_doctor_name}` : "New Patient"));

    const aptDate = selectedLocalizedSlot ? selectedLocalizedSlot.userDateYMD : form.selectedDate;
    const aptTime = selectedLocalizedSlot ? selectedLocalizedSlot.userTime12 : form.selectedSlot;
    const hospitalDate = selectedLocalizedSlot ? selectedLocalizedSlot.hospitalDateYMD : form.selectedDate;
    const hospitalSlot = selectedLocalizedSlot ? selectedLocalizedSlot.hospitalSlot24 : form.selectedSlot;
    const hospitalTime = selectedLocalizedSlot ? selectedLocalizedSlot.hospitalTime12 : form.selectedSlot;
    const tenantTz = tenant.hours?.timezone || tenant.doctor?.availability?.timezone || HOSPITAL.TIMEZONE || "Asia/Kolkata";
    const isoStartTime = selectedLocalizedSlot
      ? selectedLocalizedSlot.isoTimestamp
      : toISO(form.selectedDate, form.selectedSlot, tenantTz);
    const isoEndTime = selectedLocalizedSlot
      ? new Date(new Date(selectedLocalizedSlot.isoTimestamp).getTime() + (tenant.hours?.consultationSlotMinutes || 30) * 60000).toISOString()
      : toISO(form.selectedDate, addMinutes(form.selectedSlot, tenant.hours?.consultationSlotMinutes || 30), tenantTz);

    const newAppointment: BookedAppointment = {
      id: `apt-${Date.now()}`,
      patientId: authUser?.id || `usr-${Date.now().toString().slice(-4)}`,
      patientName: form.name.trim(),
      patientPhone: form.phone.trim(),
      patientEmail: form.email.trim().toLowerCase(),
      date: aptDate,
      time: aptTime,
      slot: hospitalSlot,
      hospitalDate,
      hospitalSlot,
      hospitalTime,
      userDate: aptDate,
      userTime: aptTime,
      timeZone: userTzInfo.timeZone,
      doctorId: chosenDoctorId,
      doctorName: chosenDoctorName,
      hospitalId: tenant.id,
      continuityStatus: contStatus,
      type: isOverseasPatient ? "Online Tele-Consultation" : "In-Person Hospital Visit",
      chiefReason: form.notes.trim() || "General Consultation & Follow-up",
      status: "Confirmed",
      createdAt: new Date().toISOString(),
    };
    const payload: AppointmentPayload = {
      patientDetails: {
        name:  form.name.trim(),
        email: form.email.trim().toLowerCase(),
        phone: form.phone.trim(),
      },
      startTime: isoStartTime,
      endTime:   isoEndTime,
      providerCalendarId:      selectedDoctor?.calendar_id || "",
      patientCalendarSyncRequested: form.syncToPatientCal,
      doctorId: chosenDoctorId,
      doctorName: chosenDoctorName,
      hospitalId: tenant.id,
      continuityStatus: contStatus,
    };

    try {
    const result = await api.appointments.book({
      user_email: payload.patientDetails.email,
      user_name: payload.patientDetails.name,
      start_time: payload.startTime,
      end_time: payload.endTime,
      summary: `Homoeopathy Consultation with ${chosenDoctorName} — ${tenant.name}`,
      description: `Clinical consultation with ${chosenDoctorName} at ${tenant.name} (${tenant.contact.address.city}).\nType: ${newAppointment.type}\nContinuity: ${contStatus}\nReason: ${newAppointment.chiefReason}`,
      user_phone: payload.patientDetails.phone,
      hospital_id: tenant.id,
      doctor_id: chosenDoctorId,
      continuity_status: contStatus,
      hospital_date: hospitalDate,
      hospital_slot: hospitalSlot,
      user_date: aptDate,
      user_time: aptTime,
      user_timezone: userTzInfo.timeZone,
      consultation_type: newAppointment.type,
      ...(requiresPolicies && policyAcceptance ? { policy_acceptance: {
        version: policyAcceptance.version,
        terms_accepted: policyAcceptance.terms_accepted,
        privacy_accepted: policyAcceptance.privacy_accepted,
      } } : {}),
    });

    recordAppointment(result.appointment);
    setConfirmed({ ...payload, status: result.appointment.status === "Pending" ? "Pending" : "Confirmed",
      emailDelivery: typeof result.email_delivery?.status === "string" ? result.email_delivery.status :
        result.email_delivery?.success ? "Dispatched" : "Not dispatched",
      calendarDelivery: result.calendar_event?.success ? "Invitation dispatched" :
        typeof result.calendar_event?.status === "string" ? result.calendar_event.status.replaceAll("_", " ") : "Not configured",
    });
    } catch (error) {
      if (error instanceof Error && "status" in error && error.status === 412) {
        setPolicyAcceptance(null);
        setPolicyReload((value) => value + 1);
        setPolicyError(error.message);
      } else {
        setErrors({ selectedSlot: error instanceof Error ? error.message : "Appointment could not be booked." });
      }
    } finally {
      setLoading(false);
    }
  };

  if (confirmed) {
    return (
      <div className="py-4">
        {USE_MOCK_DATA && (
          <p className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm">
            Demo booking saved in this browser only. No real appointment, payment, email, or calendar event was created.
          </p>
        )}
        <AppointmentConfirmationBanner payload={confirmed} onReset={() => { setForm(INITIAL); setPolicyAcceptance(null); setConfirmed(null); }} />
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto" style={{ animation: "fadeInUp 0.4s ease both" }}>
      {USE_MOCK_DATA && (
        <p className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm">
          Demo simulation: use synthetic patient details only. Availability and policies are sample data;
          no real appointment, payment, email, or calendar event will be created.
        </p>
      )}
      {/* Page header with Local Clock */}
      <div className="mb-5 flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-stone-200/80 pb-4">
        <div>
          <h1 className="text-2xl font-black text-stone-800 tracking-tight flex items-center gap-2">
            <span>📅</span> Book a Consultation
          </h1>
          <p className="text-stone-500 text-xs sm:text-sm mt-0.5">
            Select a {USE_MOCK_DATA ? "sample" : "verified"} appointment slot with {tenant.name} ({tenant.contact.address.city}).
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="bg-emerald-50 border border-emerald-200/90 rounded-xl px-3 py-1.5 text-[11px] font-semibold text-emerald-950 flex items-center gap-1.5 shadow-2xs">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
            <span>Your Time:</span>
            <strong className="font-bold">{userTzInfo.formattedTime}</strong>
            <span className="text-emerald-700 text-[10px]">({userTzInfo.label})</span>
          </div>
        </div>
      </div>

      {/* ── Attending Doctor Profile & Clinical Credentials Card ── */}
      <AttendingDoctorCard
        tenant={tenant}
        activeDoctor={activeDoctor}
        selectedDoctor={selectedDoctor}
        onSelectDoctor={selectDoctor}
      />

      {/* ── Dynamic Walk-in vs Scheduled Consultation Guide ─────────── */}
      <ConsultationScheduleGuide
        tenant={tenant}
        activeDoctor={activeDoctor}
        userTzInfo={userTzInfo}
        sessionHours={sessionHours}
      />

      <form id="appointment-form" onSubmit={handleSubmit} noValidate className="space-y-5">
        <label className="block bg-white rounded-2xl p-4 text-sm font-semibold">
          Consulting physician
          <select aria-label="Consulting physician" value={selectedDoctor?.id || ""}
            onChange={(event) => selectDoctor(continuity?.hospital_doctors.find((doctor) => doctor.id === event.target.value) || null)}
            className="block w-full mt-2 rounded-xl border border-stone-300 p-2">
            <option value="">Let reception assign an available doctor</option>
            {continuity?.hospital_doctors.map((doctor) => <option key={doctor.id} value={doctor.id}>{doctor.name}</option>)}
          </select>
          <p className="text-xs font-normal mt-2">Without a doctor choice, this slot is reserved for reception assignment.</p>
        </label>
        {/* ── Patient details ────────────────────────── */}
        <PatientDetailsCard
          form={form}
          errors={errors}
          onNameChange={handleNameChange}
          onEmailChange={(val: string) => update("email", val)}
          onEmailBlur={handleEmailBlur}
          onPhoneChange={(full: string) => update("phone", full)}
        />

        {/* ── Patient Doctor Continuity & Care Preference ── */}
        <PatientDoctorContinuityBanner
          continuity={continuity}
          loading={continuityLoading}
          selectedDoctor={selectedDoctor}
          onSelectDoctor={selectDoctor}
          onSelectDate={(d: string) => {
            update("selectedDate", d);
            update("selectedSlot", "");
          }}
        />

        {/* ── Auto-Detected Local Timezone Indicator ── */}
        <div className="bg-white rounded-2xl border border-stone-200 card-shadow p-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="text-xl">🌐</span>
            <div>
              <p className="font-bold text-stone-900 text-xs sm:text-sm">
                Consultation Availability in Your Local Time
              </p>
              <p className="text-stone-500 text-[11px]">
                Times and calendar are automatically synced to your detected location ({userTzInfo.label || userTzInfo.regionName}).
              </p>
            </div>
          </div>
          <span className="text-[11px] font-bold text-emerald-800 bg-emerald-100/80 px-2.5 py-1 rounded-full border border-emerald-200 flex-shrink-0">
            📍 {userTzInfo.label || userTzInfo.regionName}
          </span>
        </div>

        {/* ── Calendar picker ────────────────────────── */}
        <div>
          <CalendarPicker
            selectedDate={form.selectedDate}
            onSelectDate={(d: string) => {
              update("selectedDate", d);
              update("selectedSlot", "");
              setSelectedLocalizedSlot(null);
            }}
            bookedDates={[]}
            error={errors.selectedDate}
          />
        </div>

        {/* ── Time slot grid ─────────────────────────── */}
        <DashboardErrorBoundary featureName="Consultation Time Slot Selector">
          <AppointmentSlotPicker
            selectedDate={form.selectedDate}
            selectedSlot={form.selectedSlot}
            onSelectSlot={handleSelectSlot}
            onSelectDate={(d: string) => {
              update("selectedDate", d);
              update("selectedSlot", "");
              setSelectedLocalizedSlot(null);
            }}
            selectedLocalizedSlotKey={selectedLocalizedSlot?.slotKey}
            selectedDoctor={selectedDoctor}
            error={errors.selectedSlot}
          />
        </DashboardErrorBoundary>

        {/* ── Calendar sync toggle ───────────────────── */}
        <label
          htmlFor="sync-cal"
          className="flex items-center gap-3 bg-white rounded-2xl card-shadow px-5 py-4 cursor-pointer"
        >
          <input
            id="sync-cal"
            type="checkbox"
            checked={form.syncToPatientCal}
            onChange={(e) => update("syncToPatientCal", e.target.checked)}
            className="w-5 h-5 accent-emerald-700 rounded flex-shrink-0"
          />
          <div>
            <p className="text-stone-800 font-semibold text-sm">📅 Add to my Google Calendar</p>
            <p className="text-stone-400 text-xs mt-0.5">
              {USE_MOCK_DATA ? "Demo preference only — no calendar invite or email will be sent." :
                "A native Calendar invite will be sent to your email — no extra login needed."}
            </p>
          </div>
        </label>

        {/* ── Notes with Clinical Pre-Consultation Triage ─────────────────────────── */}
        <Card variant="default" className="space-y-3">
          <Textarea
            id="notes"
            label="Chief Complaints / Symptoms & Reason for Consultation"
            value={form.notes}
            onChange={(e) => update("notes", e.target.value)}
            placeholder="Describe your chief complaints or symptoms (e.g. acute headache, indigestion, joint stiffness)…"
            rows={3}
          />
          {form.notes && form.notes.trim().length > 5 && (
            <div className="bg-emerald-50/90 border border-emerald-200/90 rounded-xl p-3 text-xs flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-emerald-950 font-medium">
                <span className="font-extrabold text-emerald-800">⚡ Clinical Pre-Consultation Triage:</span>
                <span>
                  {form.notes.toLowerCase().includes("bleeding") || form.notes.toLowerCase().includes("chest pain")
                    ? "⚠️ High Urgency Acute Care Advised"
                    : form.notes.toLowerCase().includes("headache") || form.notes.toLowerCase().includes("bloating") || form.notes.toLowerCase().includes("pain")
                    ? "Recommended: In-Person Classical Homoeopathy Review"
                    : "Standard OPD Consultation"}
                </span>
              </div>
              <Badge variant="success" size="sm">
                Clinical Triage
              </Badge>
            </div>
          )}
        </Card>

        {requiresPolicies && (
          <>
            <BookingPolicies key={`${tenant.id}-${policyUserId}-${policyReload}`} hospitalId={tenant.id} onChange={handlePolicyChange} />
            {policyError && <p role="alert" className="text-sm text-rose-700">{policyError}</p>}
          </>
        )}

        {/* ── Submit ─────────────────────────────────── */}
        <Button
          id="appt-submit"
          type="submit"
          variant="primary"
          size="lg"
          fullWidth
          isLoading={loading}
          className="py-4 text-base rounded-2xl shadow-md"
        >
          Confirm Appointment →
        </Button>
      </form>
    </div>
  );
};

export default AppointmentsPage;
