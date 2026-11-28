import React, { useState, useEffect } from "react";
import type { BookedAppointment } from "@core/types";
import { getHospitalTimeInfo } from "../../../core/timezone";
import { Modal, Input, Select, Textarea, Button } from "../../../shared/ui";
import { useTenant } from "@core/tenancy";
import { api } from "@app/api/apiServiceFacade";

interface AppointmentBookingModalProps {
  isOpen: boolean;
  onClose: () => void;
  onBookAppointment: (appointment: BookedAppointment) => Promise<void> | void;
}

export const AppointmentBookingModal: React.FC<AppointmentBookingModalProps> = ({
  isOpen,
  onClose,
  onBookAppointment,
}) => {
  const { tenant } = useTenant();
  const doctors = (tenant.doctors?.length ? tenant.doctors : [tenant.doctor]).filter((doctor) => doctor.id && doctor.isActive !== false);
  const hospitalTime = getHospitalTimeInfo(tenant.hours?.timezone);
  const [firstName, setFirstName] = useState("");
  const [middleName, setMiddleName] = useState("");
  const [lastName, setLastName] = useState("");
  const [patientPhone, setPatientPhone] = useState("");
  const [patientEmail, setPatientEmail] = useState("");
  const [doctorId, setDoctorId] = useState(doctors.length === 1 ? doctors[0].id || "" : "");
  const [date, setDate] = useState(() => hospitalTime.todayYMD);
  const [slot, setSlot] = useState("");
  const [allSlots, setAllSlots] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [type, setType] = useState<"In-Person Hospital Visit" | "Online Tele-Consultation">("In-Person Hospital Visit");
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [nameErrors, setNameErrors] = useState<{ firstName?: string; lastName?: string }>({});

  useEffect(() => {
    if (!isOpen || !doctorId || !date) return;
    const controller = new AbortController();
    setChecking(true);
    setError(null);
    setAllSlots([]);
    api.appointments.getAvailability(tenant.id, date, doctorId, controller.signal).then((availability) => {
      if (controller.signal.aborted) return;
      const slots = availability.slots.filter((candidate) =>
        candidate.date === date && candidate.available_capacity > 0 && new Date(candidate.start_time).getTime() > Date.now(),
      ).map((candidate) => candidate.slot);
      setAllSlots(slots);
      setSlot((previous) => slots.includes(previous) ? previous : slots[0] || "");
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Availability could not be loaded.");
    }).finally(() => { if (!controller.signal.aborted) setChecking(false); });
    return () => controller.abort();
  }, [isOpen, tenant.id, doctorId, date]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const errors: { firstName?: string; lastName?: string } = {};
    if (!firstName.trim()) {
      errors.firstName = "First name is required.";
    } else if (firstName.trim().length < 2) {
      errors.firstName = "Min 2 characters required.";
    }

    if (!lastName.trim()) {
      errors.lastName = "Last name is required.";
    } else if (lastName.trim().length < 2) {
      errors.lastName = "Min 2 characters required.";
    }

    if (Object.keys(errors).length > 0) {
      setNameErrors(errors);
      return;
    }
    setNameErrors({});

    const doctor = doctors.find((candidate) => candidate.id === doctorId);
    if (!patientPhone.trim() || !patientEmail.trim() || !doctor || !allSlots.includes(slot)) {
      setError("Enter patient contact details and select an available doctor and slot.");
      return;
    }

    const combinedName = [firstName.trim(), middleName.trim(), lastName.trim()].filter(Boolean).join(" ");

    const newApt: BookedAppointment = {
      id: `apt-${Date.now().toString(36)}`,
      patientId: `usr-${Math.floor(100 + Math.random() * 900)}`,
      patientName: combinedName,
      firstName: firstName.trim(),
      middleName: middleName.trim() || undefined,
      lastName: lastName.trim(),
      patientPhone: patientPhone.trim(),
      patientEmail: patientEmail.trim().toLowerCase(),
      hospitalId: tenant.id,
      doctorId,
      doctorName: doctor.name,
      date,
      slot,
      time: slot,
      type,
      chiefReason: reason.trim() || "Routine Hospital Consultation",
      status: "Confirmed",
      notes: notes.trim() || undefined,
    };

    setSaving(true);
    setError(null);
    try {
    await onBookAppointment(newApt);
    onClose();
    // Reset form
    setFirstName("");
    setMiddleName("");
    setLastName("");
    setPatientPhone("");
    setPatientEmail("");
    setReason("");
    setNotes("");
    setNameErrors({});
    } catch (error) {
      setError(error instanceof Error ? error.message : "Appointment was not saved.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Book New Consultation / Appointment"
      subtitle="Schedule walk-in hospital visits or virtual video consultations directly"
      size="md"
      footer={
        <div className="flex items-center justify-end gap-2 w-full">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onClose}
            disabled={saving}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            form="appointment-booking-form"
            variant="primary"
            size="sm"
            disabled={saving || checking || !doctorId || !slot}
          >
            <span>✓</span> {saving ? "Saving..." : "Confirm & Book Appointment"}
          </Button>
        </div>
      }
    >
      <form id="appointment-booking-form" onSubmit={handleSubmit} className="p-4 sm:p-6 space-y-4 text-xs">
        {error && <p role="alert" className="text-rose-700">{error}</p>}
        <Select label="Assigned doctor *" value={doctorId} required
          onChange={(event) => { setDoctorId(event.target.value); setSlot(""); }}
          options={[{ value: "", label: "Select a physician" }, ...doctors.map((doctor) => ({
            value: doctor.id || "", label: doctor.name,
          }))]} />
        <Input label="Patient email *" type="email" required value={patientEmail}
          onChange={(event) => setPatientEmail(event.target.value)} />
        {/* Patient Name Section: First Name *, Middle Name (Optional), Last Name * */}
        <div>
          <label className="text-[10px] font-extrabold text-stone-500 uppercase tracking-wider block mb-1">
            Patient Name *
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <Input
                label="First Name *"
                required
                placeholder="e.g. Rahul"
                value={firstName}
                onChange={(e) => {
                  setFirstName(e.target.value);
                  if (nameErrors.firstName) setNameErrors((prev) => ({ ...prev, firstName: undefined }));
                }}
                errorMessage={nameErrors.firstName}
              />
            </div>
            <div>
              <Input
                label="Middle Name"
                placeholder="(Optional)"
                value={middleName}
                onChange={(e) => setMiddleName(e.target.value)}
              />
            </div>
            <div>
              <Input
                label="Last Name *"
                required
                placeholder="e.g. Sharma"
                value={lastName}
                onChange={(e) => {
                  setLastName(e.target.value);
                  if (nameErrors.lastName) setNameErrors((prev) => ({ ...prev, lastName: undefined }));
                }}
                errorMessage={nameErrors.lastName}
              />
            </div>
          </div>
          {(firstName.trim() || lastName.trim()) && (
            <p className="text-[11px] text-stone-500 font-medium mt-1.5">
              Full Name: <strong className="text-emerald-950">{[firstName.trim(), middleName.trim(), lastName.trim()].filter(Boolean).join(" ")}</strong>
            </p>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input
            label="Phone Number (WhatsApp) *"
            type="tel"
            required
            placeholder="+91 98450 12345"
            value={patientPhone}
            onChange={(e) => setPatientPhone(e.target.value)}
          />

          <Select
            label="Consultation Mode *"
            value={type}
            onChange={(e) => setType(e.target.value as any)}
            options={[
              { value: "In-Person Hospital Visit", label: "🌿 In-Person Hospital Visit" },
              { value: "Online Tele-Consultation", label: "💻 Online Tele-Consultation" },
            ]}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input
            label="Appointment Date *"
            type="date"
            min={hospitalTime.todayYMD}
            required
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />

          <Select
            label="Time Slot *"
            value={slot}
            onChange={(e) => setSlot(e.target.value)}
            required
            disabled={checking}
            options={[{ value: "", label: checking ? "Checking availability..." : "Select an available slot" },
              ...allSlots.map((s) => ({ value: s, label: s }))]}
          />
        </div>


        <Textarea
          label="Chief Complaint / Reason for Visit *"
          rows={2}
          required
          placeholder="e.g. Gastritis symptoms, chronic joint swelling, skin eczema follow-up…"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />

        <Input
          label="Doctor / Hospital Notes (Optional)"
          placeholder="e.g. Advised to bring previous lab reports & fasting"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </form>
    </Modal>
  );
};

export default AppointmentBookingModal;
