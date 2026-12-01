import { describe, it, expect } from "vitest";
import { currencyAmountFitsPrecision, formatCurrency } from "../shared/utils/currency";
import { countryCurrency, loadCurrencyCatalog } from "../core/api/currencyCatalog";
import { formatINR } from "../shared/utils/format";
import * as timezone from "../core/timezone";

describe("Location-Based Currency Resolution & Modular Timezone", () => {
  describe("Babel currency catalog", () => {
    it("resolves countries beyond the old demo list and uses the same aliases as the backend", async () => {
      const catalog = await loadCurrencyCatalog();
      expect(countryCurrency(catalog, "Brazil")?.code).toBe("BRL");
      expect(countryCurrency(catalog, "BRA")?.code).toBe("BRL");
      expect(countryCurrency(catalog, "United States")?.code).toBe("USD");
      expect(countryCurrency(catalog, "UK")?.code).toBe("GBP");
    });

    it("requires a selection for an unknown or multiple-currency country", async () => {
      const catalog = await loadCurrencyCatalog();
      expect(countryCurrency(catalog, "")).toBeNull();
      expect(countryCurrency(catalog, "Unknown Land")).toBeNull();
      expect(countryCurrency(catalog, "BT")).toBeNull();
      expect(countryCurrency(catalog, "PA")).toBeNull();
    });
  });

  describe("formatCurrency", () => {
    it("formats amounts in USD with dollar symbol", () => {
      const formatted = formatCurrency(150, "USD", "$");
      expect(formatted).toBe("$150");
    });

    it("formats amounts in GBP with pound symbol", () => {
      const formatted = formatCurrency(2500, "GBP", "£");
      expect(formatted).toBe("£2,500");
    });

    it("formats amounts in AED", () => {
      const formatted = formatCurrency(500, "AED", "AED");
      expect(formatted.replace(/\u00a0/g, " ")).toBe("AED 500");
    });

    it("formats INR with Indian rupee symbol", () => {
      const formatted = formatCurrency(1500, "INR", "₹");
      expect(formatted).toBe("₹1,500");
    });

    it("retains the currency's standard fractional precision", () => {
      expect(formatCurrency(1.234, "KWD", "KWD")).toContain("1.234");
      expect(currencyAmountFitsPrecision(0.0000001, 2)).toBe(false);
      expect(currencyAmountFitsPrecision(1.234, 3)).toBe(true);
      expect(currencyAmountFitsPrecision(1.5, 0)).toBe(false);
    });

    it("formatINR backward-compatible helper works as expected", () => {
      expect(formatINR(750)).toBe("₹750");
      expect(formatINR(12500)).toBe("₹12,500");
    });
  });

  describe("Modular Timezone Facade Re-export Integrity", () => {
    it("exports all critical timezone functions and constants", () => {
      expect(typeof timezone.getUserTimezone).toBe("function");
      expect(typeof timezone.inferTimezoneFromLocation).toBe("function");
      expect(typeof timezone.getHospitalTimeInfo).toBe("function");
      expect(typeof timezone.normalizeSlotToTime).toBe("function");
      expect(typeof timezone.normalizeTimeToSlot).toBe("function");
      expect(typeof timezone.isSlotPassed).toBe("function");
      expect(typeof timezone.mapHospitalSlotToUserTime).toBe("function");
      expect(typeof timezone.getMappedSessionHours).toBe("function");
      expect(typeof timezone.formatDualDateTime).toBe("function");
      expect(timezone.COMMON_TIMEZONES).toBeDefined();
      expect(timezone.COMMON_TIMEZONES.length).toBeGreaterThan(0);
      expect(timezone.CANONICAL_TIMEZONE_ABBREVIATIONS).toBeDefined();
      expect(timezone.CANONICAL_TIMEZONE_ABBREVIATIONS["Asia/Kolkata"]).toBe("IST");
    });

    it("infers timezone correctly from countries", () => {
      expect(timezone.inferTimezoneFromLocation("India").timeZone).toBe("Asia/Kolkata");
      expect(timezone.inferTimezoneFromLocation("USA", "New York", "New York").timeZone).toBe("America/New_York");
      expect(timezone.inferTimezoneFromLocation("UK", undefined, "London").timeZone).toBe("Europe/London");
      expect(timezone.inferTimezoneFromLocation("UAE", undefined, "Dubai").timeZone).toBe("Asia/Dubai");
    });
  });
});
