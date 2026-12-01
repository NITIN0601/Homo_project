import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { apiFetchMock } = vi.hoisted(() => ({ apiFetchMock: vi.fn() }));

vi.mock("../core/config", async (importOriginal) => ({
  ...await importOriginal<typeof import("../core/config")>(),
  USE_MOCK_DATA: false,
}));
vi.mock("../core/api/client/httpClient", () => ({ apiFetch: apiFetchMock }));

import { processSecureImageUpload } from "../domains/clinical-ehr/api/imageUploadPipeline";

let testTime = Date.UTC(2026, 0, 1);

describe("processSecureImageUpload", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    testTime += 60_000;
    vi.setSystemTime(testTime);
    apiFetchMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("uses the authenticated hash-verification contract without uploading file bytes", async () => {
    apiFetchMock.mockResolvedValue({
      allowed: true,
      hash: "sha256-value",
      record_id: "hash-record-1",
    });
    const file = new Blob(["image bytes"], { type: "image/png" });

    await expect(processSecureImageUpload(file, "tongue.png", "sha256-value"))
      .resolves.toEqual({
        allowed: true,
        fileHash: "sha256-value",
        recordId: "hash-record-1",
      });

    expect(apiFetchMock).toHaveBeenCalledWith("/upload/check-file-hash", {
      method: "POST",
      body: JSON.stringify({
        file_hash: "sha256-value",
        file_name: "tongue.png",
        file_size_bytes: file.size,
        mime_type: "image/png",
      }),
    });
  });

  it("reports duplicate file hashes explicitly", async () => {
    apiFetchMock.mockRejectedValue(new Error("This file has already been registered."));

    await expect(processSecureImageUpload(
      new Blob(["image"], { type: "image/png" }),
      "tongue.png",
      "sha256-value",
    )).rejects.toThrow("This identical image has already been uploaded.");
  });
});
