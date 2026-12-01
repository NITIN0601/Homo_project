import { sha256 } from "@noble/hashes/sha256";

const HASH_CHUNK_SIZE_BYTES = 1024 * 1024;

export async function hashBlobIncrementally(blob: Blob, signal?: AbortSignal): Promise<string> {
  const hasher = sha256.create();

  for (let offset = 0; offset < blob.size; offset += HASH_CHUNK_SIZE_BYTES) {
    if (signal?.aborted) {
      throw new DOMException("Hashing was cancelled.", "AbortError");
    }

    const end = Math.min(offset + HASH_CHUNK_SIZE_BYTES, blob.size);
    const chunk = new Uint8Array(await blob.slice(offset, end).arrayBuffer());
    if (signal?.aborted) {
      throw new DOMException("Hashing was cancelled.", "AbortError");
    }
    hasher.update(chunk);

    if (end < blob.size) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  return Array.from(hasher.digest(), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
