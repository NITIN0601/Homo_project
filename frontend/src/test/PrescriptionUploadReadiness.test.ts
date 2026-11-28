import { describe, expect, it, vi } from "vitest";

vi.mock("../core/api/client/httpClient", () => ({
  USE: true,
  apiFetch: vi.fn(),
  serverFetch: vi.fn(),
}));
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
});
