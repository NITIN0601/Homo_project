// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

vi.mock("../core/config", async (importOriginal) => {
  const original = await importOriginal<typeof import("../core/config")>();
  return { ...original, USE_MOCK_DATA: false };
});
vi.mock("@core/tenancy", () => ({ useTenant: () => ({ tenant: { doctor: { name: "Doctor", title: "Doctor" } } }) }));
vi.mock("@app/store", () => ({ MEDICINE_CATALOGUE: [] }));

import { DoctorPrescriptionUploadModal } from "../domains/dispensary-pharmacy/modals/DoctorPrescriptionUploadModal";
import { PrescribeRemedyModal } from "../domains/dispensary-pharmacy/modals/PrescribeRemedyModal";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("real-data prescription forms", () => {
  it("disables both prescription actions and does not report a simulated save", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const save = vi.fn();
    const prescribe = vi.fn();
    const patient = { id: "patient-a", name: "Patient", initials: "P", email: "patient@example.test", role: "patient" as const };
    act(() => root.render(
      <>
        <DoctorPrescriptionUploadModal isOpen onClose={vi.fn()} patientList={[patient]} onSavePrescription={save} />
        <PrescribeRemedyModal isOpen patient={patient} onClose={vi.fn()} onPrescribeRemedy={prescribe} />
      </>,
    ));
    for (const id of ["doctor-prescription-form", "prescribe-remedy-form"]) {
      const form = document.getElementById(id) as HTMLFormElement;
      const button = document.querySelector(`button[form="${id}"]`) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      expect(form.textContent).toContain("Prescription creation is unavailable");
      act(() => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    }
    expect(save).not.toHaveBeenCalled();
    expect(prescribe).not.toHaveBeenCalled();
    act(() => root.unmount());
    container.remove();
  });
});
