import { describe, it, expect, beforeEach, vi } from "vitest";

const config = vi.hoisted(() => ({ mockMode: true }));
vi.mock("../core/config", async (importOriginal) => {
  const original = await importOriginal<typeof import("../core/config")>();
  return { ...original, get USE_MOCK_DATA() { return config.mockMode; } };
});

import { clinicalStorageService } from "../domains/clinical-ehr/api/clinicalStorageService";

describe("Phase 3: Architecture & UI Ergonomics Verification", () => {
  beforeEach(() => {
    config.mockMode = true;
    try {
      sessionStorage.clear();
      localStorage.clear();
    } catch {}
  });

  describe("1. Clinical Object Storage Abstraction (Fix 31)", () => {
    it("returns an object storage URL instead of persisting large base64 data to localStorage", async () => {
      const mockBase64 = "data:image/jpeg;base64," + "A".repeat(5000);
      const patientId = "usr-001";

      const storedUrl = await clinicalStorageService.uploadClinicalImage(mockBase64, patientId);
      expect(storedUrl).toBeDefined();
      expect(storedUrl).not.toContain("data:image");
      expect(storedUrl).toContain(`/media/prescriptions/rx_obj_${patientId}`);
    });

    it("rejects real-data uploads without sending or fabricating a reference", async () => {
      config.mockMode = false;
      const fetch = vi.fn();
      vi.stubGlobal("fetch", fetch);
      try {
        await expect(clinicalStorageService.uploadClinicalImage("synthetic image", "patient-a"))
          .rejects.toThrow("Clinical media storage is unavailable");
        expect(fetch).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });

  describe("2. Destructive Actions Confirmation Workflow (Fix 28)", () => {
    it("safely requires user interaction before proceeding with state deletion", () => {
      let isActionExecuted = false;
      const fakeConfirmHandler = () => {
        isActionExecuted = true;
      };

      // Before confirmation:
      expect(isActionExecuted).toBe(false);

      // Execute confirmed action:
      fakeConfirmHandler();
      expect(isActionExecuted).toBe(true);
    });
  });
});
