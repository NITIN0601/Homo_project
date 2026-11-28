import React, { useState, useEffect, useMemo, useId } from "react";
import type { HospitalTenantConfig, HospitalDoctor } from "@core/types/tenant";
import { Modal } from "../../../shared/ui/Modal";
import { Button } from "../../../shared/ui/Button";
import { Input } from "../../../shared/ui/Input";
import { DoctorProfileFields, type DoctorProfileValues } from "../components/forms/DoctorProfileFields";

export interface UpdateDoctorModalProps {
  isOpen: boolean;
  onClose: () => void;
  hospital: HospitalTenantConfig | null;
  onSaveDoctor: (
    hospitalId: string,
    doctorId: string,
    updatedDoctor: HospitalDoctor
  ) => Promise<void> | void;
  onCreateDoctor?: (hospitalId: string, doctor: HospitalDoctor) => Promise<void>;
}

interface UpdateDoctorBodyProps {
  isOpen: boolean;
  hospital: HospitalTenantConfig;
  onClose: () => void;
  onSaveDoctor: (
    hospitalId: string,
    doctorId: string,
    updatedDoctor: HospitalDoctor
  ) => Promise<void> | void;
  onCreateDoctor?: (hospitalId: string, doctor: HospitalDoctor) => Promise<void>;
}

const UpdateDoctorBody: React.FC<UpdateDoctorBodyProps> = ({
  isOpen,
  hospital,
  onClose,
  onSaveDoctor,
  onCreateDoctor,
}) => {
  const formId = useId();
  const doctorRoster: HospitalDoctor[] = useMemo(() => {
    if (hospital.doctors && hospital.doctors.length > 0) {
      return hospital.doctors;
    }
    return [hospital.doctor];
  }, [hospital]);

  const [selectedDocIndex, setSelectedDocIndex] = useState(0);
  const newDoctor = useMemo<HospitalDoctor>(() => ({
    name: "", title: "", regNo: "", experienceYears: 0, qualifications: "",
    email: "", phone: "", specialties: [], consultationFee: 0,
    availability: { timezone: hospital.hours?.timezone, morningHours: hospital.hours?.morningDisplay,
      eveningHours: hospital.hours?.eveningDisplay },
  }), [hospital.hours]);
  const activeDoc = selectedDocIndex === -1 ? newDoctor : doctorRoster[selectedDocIndex] || hospital.doctor;

  const [formData, setFormData] = useState<HospitalDoctor>(() => ({
    ...activeDoc,
    specialties: activeDoc.specialties || [],
  }));

  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const doc = selectedDocIndex === -1 ? newDoctor : doctorRoster[selectedDocIndex] || hospital.doctor;
    setFormData({
      ...doc,
      specialties: doc.specialties || [],
    });
    setError(null);
  }, [selectedDocIndex, doctorRoster, hospital.doctor, newDoctor]);

  const doctorValues: DoctorProfileValues = {
    name: formData.name,
    title: formData.title,
    qualifications: formData.qualifications || "",
    experienceYears: formData.experienceYears || 0,
    regNo: formData.regNo || "",
    consultationFee: formData.consultationFee ?? 0,
    email: formData.email ?? hospital.contact.email,
    phone: formData.phone ?? hospital.contact.phone,
    specialties: formData.specialties || [],
    aboutText: formData.aboutText || "",
    sharingPreferences: {
      sharePhoneWithPatients: formData.sharingPreferences?.shareDirectPhone ?? false,
      shareEmailWithPatients: formData.sharingPreferences?.shareDirectEmail ?? true,
    },
  };

  const handleDoctorChange = <K extends keyof DoctorProfileValues>(
    field: K,
    val: DoctorProfileValues[K]
  ) => {
    setFormData((prev) => {
      if (field === "sharingPreferences") {
        const sp = val as DoctorProfileValues["sharingPreferences"];
        return {
          ...prev,
          sharingPreferences: {
            ...prev.sharingPreferences,
            shareDirectPhone: sp?.sharePhoneWithPatients ?? false,
            shareDirectEmail: sp?.shareEmailWithPatients ?? true,
          },
        };
      }
      return {
        ...prev,
        [field]: val,
      };
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name.trim()) {
      setError("Doctor full name is required.");
      return;
    }
    if (!formData.title.trim()) {
      setError("Medical title or designation is required.");
      return;
    }

    const updated: HospitalDoctor = {
      ...formData,
      experienceYears: Number(formData.experienceYears) || 0,
      consultationFee: Number(formData.consultationFee) || 0,
    };

    setIsSaving(true);
    setError(null);
    try {
      if (selectedDocIndex === -1) {
        if (!onCreateDoctor) throw new Error("Doctor creation is not available.");
        await onCreateDoctor(hospital.id, updated);
      } else {
        if (!updated.id) throw new Error("Select a registered doctor before saving.");
        await onSaveDoctor(hospital.id, updated.id, updated);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update doctor profile.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      size="lg"
      title={<div className="flex items-center gap-2"><span className="text-xl">🩺</span><span>{selectedDocIndex === -1 ? "Add Physician to Roster" : "Update Physician Credentials"}</span></div>}
      subtitle={`Manage doctor credentials, qualifications, fees, and bio for ${hospital.name}`}
      footer={
        <>
          <Button type="button" variant="secondary" size="sm" onClick={onClose} disabled={isSaving}>Cancel</Button>
          <Button type="submit" form={formId} variant="primary" size="sm" disabled={isSaving} className="bg-indigo-600 hover:bg-indigo-500 text-white">
            {isSaving ? "Saving..." : selectedDocIndex === -1 ? "Add Doctor" : "Save Doctor Credentials"}
          </Button>
        </>
      }
    >
    <form id={formId} onSubmit={handleSave} className="space-y-5">
      {onCreateDoctor && <Button type="button" variant="secondary" disabled={isSaving}
        onClick={() => setSelectedDocIndex(selectedDocIndex === -1 ? 0 : -1)}>
        {selectedDocIndex === -1 ? "Edit existing physician" : "Add another doctor"}
      </Button>}
      {/* Doctor Selector if multiple */}
      {doctorRoster.length > 1 && (
        <div className="bg-stone-50 p-3 rounded-2xl border border-stone-200">
          <label className="block text-xs font-bold text-stone-700 mb-1">
            Select Physician to Edit ({doctorRoster.length} doctors at {hospital.name}):
          </label>
          <div className="flex flex-wrap gap-2">
            {doctorRoster.map((doc, idx) => (
              <button
                key={doc.id || doc.email || idx}
                type="button"
                onClick={() => setSelectedDocIndex(idx)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  selectedDocIndex === idx
                    ? "bg-indigo-600 text-white shadow-xs"
                    : "bg-white text-stone-700 border border-stone-200 hover:bg-stone-100"
                }`}
              >
                🩺 {doc.name || `Doctor #${idx + 1}`}
              </button>
            ))}
          </div>
        </div>
      )}

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs font-semibold">
          ⚠️ {error}
        </div>
      )}

      <DoctorProfileFields
        values={doctorValues}
        onChange={handleDoctorChange}
        disabled={isSaving}
      />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Input label="Morning consultation hours" value={formData.availability?.morningHours || ""}
          placeholder="10:00 - 13:00" onChange={(event) => setFormData((previous) => ({
            ...previous, availability: { ...previous.availability, morningHours: event.target.value },
          }))} />
        <Input label="Evening consultation hours" value={formData.availability?.eveningHours || ""}
          placeholder="17:00 - 20:00" onChange={(event) => setFormData((previous) => ({
            ...previous, availability: { ...previous.availability, eveningHours: event.target.value },
          }))} />
        <Input label="Weekly days off (comma separated)" value={formData.availability?.schedule?.offDays?.join(", ") || ""}
          placeholder="Sunday, Tuesday" onChange={(event) => setFormData((previous) => ({
            ...previous, availability: { ...previous.availability, schedule: { ...previous.availability?.schedule,
              offDays: event.target.value.split(",").map((day) => day.trim()).filter(Boolean) } },
          }))} />
        <Input label="Independent Google Calendar ID (optional)" value={formData.calendarId || ""}
          onChange={(event) => setFormData((previous) => ({ ...previous, calendarId: event.target.value || null }))} />
      </div>
      <p className="text-xs text-stone-500">This creates a physician profile and schedule, not an admin login. Without an independent calendar, appointments remain in the platform scheduler.</p>

    </form>
    </Modal>
  );
};

export const UpdateDoctorModal: React.FC<UpdateDoctorModalProps> = ({
  isOpen,
  onClose,
  hospital,
  onSaveDoctor,
  onCreateDoctor,
}) => {
  if (!hospital || !isOpen) return null;

  return (
    <UpdateDoctorBody
      isOpen={isOpen}
      hospital={hospital}
      onClose={onClose}
      onSaveDoctor={onSaveDoctor}
      onCreateDoctor={onCreateDoctor}
    />
  );
};

export default UpdateDoctorModal;
