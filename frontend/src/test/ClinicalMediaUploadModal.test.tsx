// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UserProfile } from "@core/types";
import { ClinicalMediaUploadModal } from "../domains/clinical-ehr/modals/ClinicalMediaUploadModal";

vi.mock("../core/config", async (importOriginal) => ({
  ...await importOriginal<typeof import("../core/config")>(),
  USE_MOCK_DATA: true,
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("ClinicalMediaUploadModal lifecycle", () => {
  let container: HTMLDivElement;
  let root: Root;
  let originalCreateDescriptor: PropertyDescriptor | undefined;
  let originalRevokeDescriptor: PropertyDescriptor | undefined;
  const createObjectUrl = vi.fn(() => "blob:clinical-preview");
  const revokeObjectUrl = vi.fn();
  const onClose = vi.fn();
  const onUploadMedia = vi.fn();

  const renderModal = (isOpen: boolean, initialPatientId = "patient-one") => {
    act(() => root.render(
      <ClinicalMediaUploadModal
        isOpen={isOpen}
        onClose={onClose}
        patientList={[
          { id: "patient-one", name: "Patient One" },
          { id: "patient-two", name: "Patient Two" },
        ] as UserProfile[]}
        initialPatientId={initialPatientId}
        onUploadMedia={onUploadMedia}
      />,
    ));
  };

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    createObjectUrl.mockClear();
    revokeObjectUrl.mockClear();
    onClose.mockClear();
    onUploadMedia.mockClear();
    originalCreateDescriptor = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
    originalRevokeDescriptor = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: createObjectUrl });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: revokeObjectUrl });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    if (originalCreateDescriptor) {
      Object.defineProperty(URL, "createObjectURL", originalCreateDescriptor);
    } else {
      Reflect.deleteProperty(URL, "createObjectURL");
    }
    if (originalRevokeDescriptor) {
      Object.defineProperty(URL, "revokeObjectURL", originalRevokeDescriptor);
    } else {
      Reflect.deleteProperty(URL, "revokeObjectURL");
    }
  });

  const changeValue = (
    element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
    value: string,
  ) => {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")?.set;
    setter?.call(element, value);
    act(() => element.dispatchEvent(new Event(
      element instanceof HTMLSelectElement ? "change" : "input",
      { bubbles: true },
    )));
  };

  const selectFile = (file: File) => {
    const input = document.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) throw new Error("Clinical media file input was not rendered.");
    Object.defineProperty(input, "files", { configurable: true, value: [file] });
    act(() => input.dispatchEvent(new Event("change", { bubbles: true })));
  };

  it("clears preview and patient-specific form data on close", () => {
    renderModal(true);
    selectFile(new File(["image"], "tongue.png", { type: "image/png" }));

    const title = document.querySelector<HTMLInputElement>('input[id^="input-attachment-title"]');
    const notes = document.querySelector<HTMLTextAreaElement>("textarea");
    const category = document.querySelector<HTMLSelectElement>('select[id^="select-media-category"]');
    if (!title || !notes || !category) throw new Error("Clinical media form fields were not rendered.");

    changeValue(title, "Tongue observation");
    changeValue(notes, "Patient-specific clinical note");
    changeValue(category, "voice");
    expect(document.body.textContent).toContain("tongue.png");

    const cancelButton = Array.from(document.querySelectorAll("button"))
      .find((button) => button.textContent?.trim() === "Cancel");
    if (!cancelButton) throw new Error("Modal cancel button was not rendered.");
    act(() => cancelButton.click());

    expect(onClose).toHaveBeenCalledOnce();
    renderModal(false);
    expect(revokeObjectUrl).toHaveBeenCalledWith("blob:clinical-preview");

    renderModal(true, "patient-two");
    expect(document.querySelector<HTMLInputElement>('input[id^="input-attachment-title"]')?.value).toBe("");
    expect(document.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("");
    expect(document.querySelector<HTMLSelectElement>('select[id^="select-media-category"]')?.value).toBe("image");
    expect(document.querySelectorAll("select")[0].value).toBe("patient-two");
    expect(document.body.textContent).not.toContain("Selected: tongue.png");
  });

  it("clears validation errors when the parent closes and reopens the modal", () => {
    renderModal(true);
    selectFile(new File(["invalid"], "notes.txt", { type: "text/plain" }));
    expect(document.body.textContent).toContain("Invalid file format");

    renderModal(false);
    renderModal(true, "patient-two");
    expect(document.body.textContent).not.toContain("Invalid file format");
  });

  it("does not store a temporary blob preview URL as uploaded media", () => {
    renderModal(true);
    selectFile(new File(["image"], "tongue.png", { type: "image/png" }));

    const attachButton = Array.from(document.querySelectorAll("button"))
      .find((button) => button.textContent?.includes("Attach to Patient File"));
    if (!attachButton) throw new Error("Modal attach button was not rendered.");
    act(() => attachButton.click());

    expect(onUploadMedia).toHaveBeenCalledOnce();
    expect(onUploadMedia.mock.calls[0][0].fileUrl).not.toMatch(/^blob:/);
    expect(onClose).toHaveBeenCalledOnce();
    renderModal(false);
    expect(revokeObjectUrl).toHaveBeenCalledWith("blob:clinical-preview");
  });
});
