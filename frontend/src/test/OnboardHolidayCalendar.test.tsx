// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

vi.mock("@shared/ui", async (importOriginal) => ({
  ...await importOriginal<typeof import("@shared/ui")>(),
  useToast: () => ({ error: vi.fn(), success: vi.fn() }),
}));

import { OnboardHospitalModal } from "../domains/tenant-governance/modals/OnboardHospitalModal";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("onboarding holiday calendar", () => {
  it.each([
    ["", null],
    ["usa", "usa"],
  ])("submits country override %s with the facility address", async (input, expected) => {
    const onOnboard = vi.fn().mockResolvedValue(undefined);
    await import("../core/config/currencyCatalog.generated.json");
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => root.render(
      <OnboardHospitalModal isOpen onClose={vi.fn()} existingSlugs={[]} onOnboard={onOnboard} />,
    ));
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(document.querySelectorAll("#currency-override option").length).toBeGreaterThan(1);
    });
    const fill = (selector: string, value: string) => {
      const field = document.querySelector<HTMLInputElement>(selector)!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    };
    act(() => {
      fill('input[placeholder="e.g. City Care Integrative Medical Center"]', "City Care");
      fill('input[placeholder="e.g. city-care"]', "city-care");
      fill('input[placeholder="e.g. India"]', "United States");
      fill('input[placeholder="e.g. Dr. Rajesh Sharma"]', "Dr. Test");
      fill('input[placeholder="e.g. doctor.sharma@hospital.org"]', "doctor@example.test");
      fill("#holiday-country-id", input);
    });
    const feeConfirmation = Array.from(document.querySelectorAll("label"))
      .find((label) => label.textContent?.includes("reviewed the consultation fee"))
      ?.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(feeConfirmation).toBeTruthy();
    act(() => feeConfirmation!.click());
    const form = document.querySelector<HTMLFormElement>("form")!;
    await act(async () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(onOnboard).toHaveBeenCalledWith(
      expect.objectContaining({
        holidayCalendar: { countryId: expected, languageCode: "en" },
        contact: expect.objectContaining({ address: expect.objectContaining({ country: "United States" }) }),
      }),
      expect.any(Object),
      expect.any(Object),
    );
    act(() => root.unmount());
    container.remove();
  });
});
