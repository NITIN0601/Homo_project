import { describe, expect, it } from "vitest";
import { validateClinicalFile } from "../shared/utils/fileValidation";

describe("validateClinicalFile", () => {
  it("rejects empty files before hash registration", () => {
    const emptyFile = new File([], "empty.png", { type: "image/png" });

    expect(validateClinicalFile(emptyFile)).toEqual({
      valid: false,
      error: "The selected file is empty.",
    });
  });
});
