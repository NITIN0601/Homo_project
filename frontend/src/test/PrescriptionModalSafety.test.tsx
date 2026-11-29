// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

const config = vi.hoisted(() => ({ mockMode: false }));
vi.mock("../core/config", async (importOriginal) => {
  const original = await importOriginal<typeof import("../core/config")>();
  return { ...original, get USE_MOCK_DATA() { return config.mockMode; } };
});
vi.mock("@core/tenancy", () => ({ useTenant: () => ({ tenant: { doctor: { name: "Doctor", title: "Doctor" } } }) }));
vi.mock("@app/store", () => ({
  MEDICINE_CATALOGUE: [],
  useAuth: () => ({ authUser: null }),
  useClinical: () => ({ submitConsultationPayment: vi.fn() }),
}));

import { DoctorPrescriptionUploadModal } from "../domains/dispensary-pharmacy/modals/DoctorPrescriptionUploadModal";
import { PrescribeRemedyModal } from "../domains/dispensary-pharmacy/modals/PrescribeRemedyModal";
import { ClinicalMediaUploadModal } from "../domains/clinical-ehr/modals/ClinicalMediaUploadModal";
import { CheckoutModal } from "../domains/dispensary-pharmacy/modals/CheckoutModal";
import { PayConsultationModal } from "../domains/billing-finance/modals/PayConsultationModal";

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

  it("blocks simulated media attachments and checkout in real-data mode", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const attach = vi.fn();
    const submit = vi.fn();
    act(() => root.render(
      <>
        <ClinicalMediaUploadModal isOpen onClose={vi.fn()} patientList={[]} onUploadMedia={attach} />
        <CheckoutModal isOpen onClose={vi.fn()} onSubmit={submit} cart={[]} cartSubtotalINR={0}
          authUser={null} isCustomerPaymentsEnabled />
      </>,
    ));
    for (const id of ["clinical-media-upload-form", "checkout-form"]) {
      const form = document.getElementById(id) as HTMLFormElement;
      const button = document.querySelector(`button[form="${id}"]`) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      expect(form.querySelector("input")).toBeNull();
      expect(form.textContent).toContain("unavailable");
      act(() => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    }
    expect(attach).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    act(() => root.unmount());
    container.remove();
  });

  it("does not display payment inputs when online payments are unavailable", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const submit = vi.fn();
    const invoice = {
      id: "invoice-1", patientId: "patient-1", patientName: "Patient", doctorName: "Doctor",
      visitDate: "2026-01-01", amount: 500, consultationType: "In-Person Hospital Visit" as const,
      status: "pending" as const, issuedAt: "2026-01-01",
    };
    act(() => root.render(<PayConsultationModal payingInvoice={invoice} onClose={vi.fn()} onPaymentSubmitted={submit} />));
    const button = document.querySelector('button[form="patient-settle-fee-form"]') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(document.getElementById("patient-settle-fee-form")).toBeNull();
    expect(document.body.textContent).toContain("Online payment is unavailable");
    expect(submit).not.toHaveBeenCalled();
    act(() => root.unmount());
    container.remove();
  });

  it("labels the remaining checkout and media actions as demo simulations", () => {
    config.mockMode = true;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      act(() => root.render(
        <>
          <ClinicalMediaUploadModal isOpen onClose={vi.fn()} patientList={[]} onUploadMedia={vi.fn()} />
          <CheckoutModal isOpen onClose={vi.fn()} onSubmit={vi.fn()} cart={[]} cartSubtotalINR={0}
            authUser={null} isCustomerPaymentsEnabled={false} />
        </>,
      ));
      expect(document.getElementById("clinical-media-upload-form")?.textContent).toContain("Demo only");
      expect(document.getElementById("checkout-form")?.textContent).toContain("no payment or shipment");
    } finally {
      act(() => root.unmount());
      container.remove();
      config.mockMode = false;
    }
  });
});
