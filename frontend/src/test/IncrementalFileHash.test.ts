import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { hashBlobIncrementally } from "../domains/clinical-ehr/api/incrementalFileHash";

describe("hashBlobIncrementally", () => {
  it("hashes files across bounded chunks without changing the SHA-256 digest", async () => {
    const bytes = new Uint8Array(1024 * 1024 + 37);
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = index % 251;
    }
    const blob = new Blob([bytes]);
    const expected = createHash("sha256").update(bytes).digest("hex");

    await expect(hashBlobIncrementally(blob)).resolves.toBe(expected);
  });

  it("rejects hashing when cancelled", async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(hashBlobIncrementally(new Blob(["clinical file"]), controller.signal))
      .rejects.toMatchObject({ name: "AbortError" });
  });
});
