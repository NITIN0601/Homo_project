import { describe, expect, it, vi } from "vitest";

const config = vi.hoisted(() => ({ backendEnabled: true }));
vi.mock("../core/api/client/httpClient", () => ({
  get USE() { return config.backendEnabled; },
  apiFetch: vi.fn(),
  serverFetch: vi.fn(),
}));
vi.mock("../core/config", async (importOriginal) => {
  const original = await importOriginal<typeof import("../core/config")>();
  return { ...original, USE_MOCK_DATA: false };
});
vi.mock("../domains/clinical-ehr/api/clinicalStorageService", () => ({
  clinicalStorageService: { uploadClinicalImage: vi.fn() },
}));

import { clinicalService } from "../domains/clinical-ehr/api/clinicalService";
import { clinicalStorageService } from "../domains/clinical-ehr/api/clinicalStorageService";

describe("real-data prescription upload", () => {
  it("reports unavailable before storing or simulating a prescription", async () => {
    await expect(clinicalService.patient.uploadPrescription("patient-a", "image")).rejects.toThrow(
      "Prescription upload and parsing are not configured.",
    );
    expect(clinicalStorageService.uploadClinicalImage).not.toHaveBeenCalled();
  });

  it("does not simulate an upload when the backend is disabled in real-data mode", async () => {
    config.backendEnabled = false;
    await expect(clinicalService.patient.uploadPrescription("patient-a", "image")).rejects.toThrow(
      "Prescription upload and parsing are not configured.",
    );
    expect(clinicalStorageService.uploadClinicalImage).not.toHaveBeenCalled();
  });
});
