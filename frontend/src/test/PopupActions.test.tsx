// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toastError = vi.hoisted(() => vi.fn());
vi.mock("@shared/ui", async (importOriginal) => ({
  ...await importOriginal<typeof import("@shared/ui")>(),
  useToast: () => ({ warning: vi.fn(), success: vi.fn(), error: toastError }),
}));
vi.mock("@app/store", () => ({
  useClinical: () => ({ visitSummaries: {}, addVisitSummary: vi.fn() }),
}));

import { BlockDateForm, BlockDateModal } from "../domains/scheduling/modals/BlockDateModal";
import { UpdateDoctorModal } from "../domains/tenant-governance/modals/UpdateDoctorModal";
import { OnboardHospitalModal } from "../domains/tenant-governance/modals/OnboardHospitalModal";
import { VoiceStudioProviderModal } from "../domains/clinical-ehr/components/voice/VoiceStudioProviderModal";
import { VANILLA_DEFAULT_TENANT } from "../core/config/tenants/default";
import { Modal } from "../shared/ui/Modal";
import { ExcelSyncModal } from "../domains/dispensary-pharmacy/modals/ExcelSyncModal";
import { PrescriptionCaptureModal } from "../domains/dispensary-pharmacy/modals/PrescriptionCaptureModal";
import { AdminVoiceStudioModal } from "../domains/clinical-ehr/components/voice/AdminVoiceStudioModal";
import { AppointmentCancellationModal } from "../domains/scheduling/modals/AppointmentCancellationModal";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("popup actions and portal boundaries", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("submits date blocking from the pinned footer and keeps inline forms working", () => {
    const save = vi.fn();
    const close = vi.fn();
    const props = {
      startDate: "2026-12-01",
      endDate: "2026-12-01",
      onStartDateChange: vi.fn(),
      onEndDateChange: vi.fn(),
      onSubmitBlock: save,
    };
    act(() => root.render(<BlockDateModal {...props} isOpen onClose={close} />));
    const submit = document.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(submit.form).not.toBeNull();
    expect(submit.form!.contains(submit)).toBe(false);
    act(() => submit.click());
    expect(save).toHaveBeenCalledWith("2026-12-01", "2026-12-01", expect.any(String), "ooo", { allDay: true });
    expect(close).toHaveBeenCalledOnce();

    act(() => root.render(<BlockDateForm {...props} />));
    const inlineSubmit = container.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(inlineSubmit.form!.contains(inlineSubmit)).toBe(true);
    act(() => inlineSubmit.click());
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("keeps doctor-save errors in the dialog when submitted from its footer", async () => {
    const save = vi.fn().mockRejectedValue(new Error("Save unavailable"));
    const close = vi.fn();
    await act(async () => root.render(
      <UpdateDoctorModal isOpen hospital={VANILLA_DEFAULT_TENANT} onClose={close} onSaveDoctor={save} />,
    ));
    const submit = document.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(submit.form).not.toBeNull();
    expect(submit.form!.contains(submit)).toBe(false);
    await act(async () => submit.click());
    expect(save).toHaveBeenCalledOnce();
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain("Save unavailable");
    expect(close).not.toHaveBeenCalled();
    expect(submit.disabled).toBe(false);
  });

  it("keeps calendar blocking open when the backend rejects the block", async () => {
    const save = vi.fn().mockRejectedValue(new Error("Reschedule existing appointments first."));
    const close = vi.fn();
    await act(async () => root.render(<BlockDateModal isOpen onClose={close}
      startDate="2099-11-25" endDate="" onStartDateChange={vi.fn()} onEndDateChange={vi.fn()} onSubmitBlock={save} />));
    await act(async () => document.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    expect(close).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith("Reschedule existing appointments first.");
  });

  it("preserves native enrollment validation with a submit button outside the form", () => {
    const onboard = vi.fn();
    act(() => root.render(
      <OnboardHospitalModal isOpen existingSlugs={[]} onClose={vi.fn()} onOnboard={onboard} />,
    ));
    const submit = document.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(submit.form).not.toBeNull();
    expect(submit.form!.contains(submit)).toBe(false);
    expect(submit.form!.checkValidity()).toBe(false);
    act(() => submit.click());
    expect(onboard).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it("does not substitute starter terms or privacy text for missing facility policies", () => {
    const renderModal = (initialTenant?: typeof VANILLA_DEFAULT_TENANT) => (
      <OnboardHospitalModal isOpen existingSlugs={[]} onClose={vi.fn()} onOnboard={vi.fn()} initialTenant={initialTenant} />
    );
    act(() => root.render(renderModal()));
    const assertEmptyPolicies = () => {
      const terms = document.querySelector<HTMLTextAreaElement>('textarea[placeholder^="Enter official terms"]')!;
      const privacy = document.querySelector<HTMLTextAreaElement>('textarea[placeholder^="Enter data privacy"]')!;
      expect(terms.value).toBe("");
      expect(privacy.value).toBe("");
    };
    assertEmptyPolicies();
    act(() => root.render(<React.Fragment />));
    act(() => root.render(renderModal({ ...VANILLA_DEFAULT_TENANT, legal: { ...VANILLA_DEFAULT_TENANT.legal, termsConditionsText: "", privacyPolicyText: "" } })));
    assertEmptyPolicies();
  });

  it("portals nested provider settings outside a clipping ancestor without provider calls", () => {
    const closeParent = vi.fn();
    const closeProvider = vi.fn();
    act(() => root.render(
      <Modal isOpen onClose={closeParent} title="Clinical scribe">
      <div style={{ overflow: "hidden", transform: "translateX(0)" }}>
        <VoiceStudioProviderModal isOpen onClose={closeProvider} />
      </div>
      </Modal>,
    ));
    const dialogs = document.querySelectorAll<HTMLElement>('[data-shared-modal]');
    expect(dialogs).toHaveLength(2);
    const dialog = Array.from(dialogs).find((item) =>
      item.querySelector("h3")?.textContent?.includes("Model settings"),
    )!;
    expect(dialog.textContent).toContain("External model providers are unavailable");
    expect(dialog.parentElement).toBe(document.body);
    expect(container.contains(dialog)).toBe(false);
    expect(dialog.contains(document.activeElement)).toBe(true);
    act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(closeProvider).toHaveBeenCalledOnce();
    expect(closeParent).not.toHaveBeenCalled();
    expect(document.body.style.overflow).toBe("hidden");
  });

  it("uses shared dismissal and focus behavior for import and capture dialogs", () => {
    const closeImport = vi.fn();
    act(() => root.render(<ExcelSyncModal isOpen onClose={closeImport} inventory={[]} onSyncInventory={vi.fn()} />));
    expect(document.querySelector('[data-shared-modal]')!.contains(document.activeElement)).toBe(true);
    act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(closeImport).toHaveBeenCalledOnce();

    const closeCapture = vi.fn();
    const capture = vi.fn();
    act(() => root.render(<PrescriptionCaptureModal isOpen onClose={closeCapture} onCaptureSuccess={capture} />));
    const captureDialog = document.querySelector('[data-shared-modal]')!;
    expect(captureDialog.contains(document.activeElement)).toBe(true);
    const folder = Array.from(captureDialog.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Pick from Device Folder"),
    )!;
    act(() => folder.focus());
    act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })));
    expect(document.activeElement).toBe(captureDialog.querySelector('[aria-label="Close modal"]'));
    act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(closeCapture).toHaveBeenCalledOnce();
    expect(capture).not.toHaveBeenCalled();
  });

  it("does not offer browser credential or endpoint configuration", () => {
    act(() => root.render(<VoiceStudioProviderModal isOpen onClose={vi.fn()} />));
    const dialog = document.querySelector('[data-shared-modal]')!;
    expect(dialog.querySelector("input")).toBeNull();
    expect(dialog.textContent).toContain("Do not enter real patient or clinical information");
    expect(dialog.textContent).toContain("Rotate any keys");
  });

  it("keeps the clinical scribe open when its provider settings are dismissed", () => {
    const closeScribe = vi.fn();
    act(() => root.render(
      <AdminVoiceStudioModal
        isOpen onClose={closeScribe}
        patient={{ id: "synthetic", name: "Synthetic patient", initials: "SP", email: "synthetic@example.test", role: "patient" }}
      />,
    ));
    expect(document.querySelector('[data-shared-modal]')!.textContent).toContain("Do not record, upload, or enter real patient");
    const settings = Array.from(document.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Model Settings"),
    )!;
    act(() => settings.focus());
    act(() => settings.click());
    expect(document.querySelectorAll('[data-shared-modal]')).toHaveLength(2);
    act(() => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(document.querySelectorAll('[data-shared-modal]')).toHaveLength(1);
    expect(closeScribe).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(settings);
    expect(document.body.style.overflow).toBe("hidden");
  });

  it("labels the audio demo and omits unimplemented forensic claims from the draft", async () => {
    await act(async () => root.render(
      <AdminVoiceStudioModal
        isOpen onClose={vi.fn()}
        patient={{ id: "synthetic", name: "Synthetic patient", initials: "SP", email: "synthetic@example.test", role: "patient" }}
      />,
    ));
    const dialog = document.querySelector<HTMLElement>('[data-shared-modal]')!;
    expect(dialog.textContent).toContain("does not record, transcribe, or send audio");
    const start = Array.from(dialog.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Start Demo Timer"),
    )!;
    act(() => start.click());
    expect(dialog.textContent).toContain("microphone is not used");
    const stop = Array.from(dialog.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Stop Demo Timer"),
    )!;
    act(() => stop.click());
    const sampleButton = Array.from(dialog.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Show Synthetic Sample"),
    )!;
    await act(async () => sampleButton.click());
    expect(dialog.textContent).toContain("Synthetic Sample Text (not transcribed from audio)");
    expect(dialog.textContent).toContain("Audio retention, deletion, watermarking, and integrity verification are not implemented");
    expect(dialog.textContent).not.toContain("ARCHIVED ON DISK");
    expect(dialog.textContent).not.toContain("Purge Recording");
    const jsonButton = Array.from(dialog.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Classical Homeopathy JSON"),
    )!;
    await act(async () => jsonButton.click());
    expect(dialog.textContent).not.toContain("forensic_audio_provenance");
  });

  it("keeps appointment cancellation open on failure and prevents duplicate submission", async () => {
    let rejectRequest!: (error: Error) => void;
    const cancel = vi.fn(() => new Promise<void>((_, reject) => { rejectRequest = reject; }));
    const close = vi.fn();
    await act(async () => root.render(
      <AppointmentCancellationModal isOpen appointmentId="appointment-a" onClose={close} onConfirmCancel={cancel} />,
    ));
    const button = Array.from(document.querySelectorAll("button")).find((item) =>
      item.textContent?.includes("Confirm Cancellation"),
    )!;
    act(() => { button.click(); button.click(); });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
    await act(async () => rejectRequest(new Error("Cancellation unavailable")));
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain("Cancellation unavailable");
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain("Cancellation reasons are not currently recorded");
    expect(close).not.toHaveBeenCalled();
    expect(button.disabled).toBe(false);
  });

  it("closes appointment cancellation only after the request succeeds", async () => {
    let resolveRequest!: () => void;
    const cancel = vi.fn(() => new Promise<void>((resolve) => { resolveRequest = resolve; }));
    const close = vi.fn();
    await act(async () => root.render(
      <AppointmentCancellationModal isOpen appointmentId="appointment-a" onClose={close} onConfirmCancel={cancel} />,
    ));
    const button = Array.from(document.querySelectorAll("button")).find((item) =>
      item.textContent?.includes("Confirm Cancellation"),
    )!;
    act(() => button.click());
    expect(close).not.toHaveBeenCalled();
    await act(async () => resolveRequest());
    expect(close).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledWith("appointment-a");
  });
});
