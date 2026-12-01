import { describe, expect, it } from "vitest";
import { combineFullName } from "../shared/utils/format";

describe("combineFullName", () => {
  it("trims each part and omits blank middle names", () => {
    expect(combineFullName("  Asha ", "  ", " Sen  ")).toBe("Asha Sen");
  });
});
