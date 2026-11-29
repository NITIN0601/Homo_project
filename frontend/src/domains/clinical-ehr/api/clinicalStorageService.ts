import { USE_MOCK_DATA } from "../../../core/config";

/**
 * ─── Clinical Media Object Storage Service ──────────────────────────────────
 * Demo-only placeholder references. No media bytes are stored.
 */
export const clinicalStorageService = {
  uploadClinicalImage: async (_fileOrDataUri: File | Blob | string, patientId: string): Promise<string> => {
    if (!USE_MOCK_DATA) {
      throw new Error("Clinical media storage is unavailable until secure storage and patient access are verified.");
    }

    const mediaId = `rx_obj_${patientId}_${Date.now().toString(36)}`;
    return `/media/prescriptions/${mediaId}.jpg`;
  },
};

export default clinicalStorageService;
