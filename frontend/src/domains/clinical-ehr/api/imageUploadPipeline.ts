/**
 * ─── Client-Side Image & Camera Upload Anti-Spam Control Module ───────────────
 * Implements strict camera snapshot deduplication & anti-spam rate limiting:
 *   A. Computes the SHA-256 digest in a worker using bounded-size chunks.
 *   B. Verifies hash against public.uploaded_file_hashes (Postgres 23505).
 *      If duplicate, aborts immediately with error: "This identical image has already been uploaded."
 *   C. 30-second time-based debounce cooldown mechanism on camera/upload trigger.
 */

import { USE_MOCK_DATA } from "../../../core/config";
import { apiFetch } from "../../../core/api/client/httpClient";
import { hashBlobIncrementally } from "./incrementalFileHash";

// ─── 30-Second Cooldown Tracker ───────────────────────────────────────────────
const COOLDOWN_DURATION_MS = 30000; // 30 seconds
let lastUploadTimestamp = 0;

export interface HashVerificationResult {
  allowed: boolean;
  fileHash: string;
  recordId: string;
}

interface HashVerificationResponse {
  allowed: boolean;
  record_id: string;
  hash: string;
}

/** Check if the 30-second UI cooldown is currently active */
export function getCooldownStatus(): { inCooldown: boolean; remainingSeconds: number } {
  const now = Date.now();
  const elapsed = now - lastUploadTimestamp;
  if (elapsed < COOLDOWN_DURATION_MS) {
    const remaining = Math.ceil((COOLDOWN_DURATION_MS - elapsed) / 1000);
    return { inCooldown: true, remainingSeconds: remaining };
  }
  return { inCooldown: false, remainingSeconds: 0 };
}

/** Trigger or reset the cooldown clock */
export function activateCooldown(): void {
  lastUploadTimestamp = Date.now();
}

/**
 * Compute a SHA-256 digest without loading the complete file into memory.
 */
interface HashWorkerResponse {
  hash?: string;
  error?: string;
}

export function computeImageCryptoHash(file: Blob | File, signal?: AbortSignal): Promise<string> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException("Hashing was cancelled.", "AbortError"));
  }
  if (typeof Worker === "undefined") {
    return hashBlobIncrementally(file, signal);
  }

  const worker = new Worker(new URL("./sha256.worker.ts", import.meta.url), { type: "module" });
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      worker.terminate();
      signal?.removeEventListener("abort", onAbort);
    };
    const fail = (error: Error) => {
      cleanup();
      reject(error);
    };
    const onAbort = () => fail(new DOMException("Hashing was cancelled.", "AbortError"));

    worker.onmessage = (event: MessageEvent<HashWorkerResponse>) => {
      cleanup();
      if (typeof event.data.hash === "string") {
        resolve(event.data.hash);
      } else {
        reject(new Error(event.data.error || "Hash worker returned an invalid response."));
      }
    };
    worker.onerror = (event) => {
      fail(new Error(event.message || "Hash worker failed."));
    };
    worker.onmessageerror = () => {
      fail(new Error("Hash worker returned an unreadable response."));
    };

    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) {
      onAbort();
      return;
    }

    try {
      worker.postMessage(file);
    } catch (error) {
      fail(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

// In-memory mock hash cache when USE_MOCK_DATA is true
const MOCK_REGISTERED_HASHES = new Set<string>();

/**
 * Step C & D: Complete Image Upload & Anti-Spam Pipeline
 * Returns verified hash and upload status or throws clear error toast.
 */
export async function processSecureImageUpload(
  file: File | Blob,
  fileName: string,
  fileHash: string
): Promise<HashVerificationResult> {
  // Step D: Verify 30-Second Debounce Cooldown
  const cooldown = getCooldownStatus();
  if (cooldown.inCooldown) {
    throw new Error(
      `Camera snapshot cooldown active. Please wait ${cooldown.remainingSeconds}s before snapping or uploading another image.`
    );
  }

  // If in Mock Demonstration mode
  if (USE_MOCK_DATA) {
    if (MOCK_REGISTERED_HASHES.has(fileHash)) {
      throw new Error("This identical image has already been uploaded.");
    }
    MOCK_REGISTERED_HASHES.add(fileHash);
    activateCooldown();
    return {
      allowed: true,
      fileHash,
      recordId: `mock-hash-${Date.now()}`,
    };
  }

  try {
    const data = await apiFetch<HashVerificationResponse>("/upload/check-file-hash", {
      method: "POST",
      body: JSON.stringify({
        file_hash: fileHash,
        file_name: fileName,
        file_size_bytes: file.size,
        mime_type: file.type || undefined,
      }),
    });

    activateCooldown();

    return {
      allowed: data.allowed,
      fileHash: data.hash,
      recordId: data.record_id,
    };
  } catch (err: unknown) {
    if (err instanceof Error) {
      if (err.message.toLowerCase().includes("already been registered")) {
        throw new Error("This identical image has already been uploaded.");
      }
      throw err;
    }
    throw new Error(String(err) || "Upload verification failed.");
  }
}
