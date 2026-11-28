import { describe, expect, it } from "vitest";
import { resolveMockDataMode } from "../core/config/env";

describe("environment mock-data mode", () => {
  it("allows explicit mocks only for a production demo build", () => {
    expect(resolveMockDataMode("demo", true, "true")).toBe(true);
    expect(resolveMockDataMode("production", true, "true")).toBe(false);
    expect(resolveMockDataMode("demo", true, "false")).toBe(false);
    expect(resolveMockDataMode("demo", true, undefined)).toBe(false);
  });

  it("keeps the existing development default while honoring an explicit opt-out", () => {
    expect(resolveMockDataMode("development", false, undefined)).toBe(true);
    expect(resolveMockDataMode("development", false, "false")).toBe(false);
  });
});
