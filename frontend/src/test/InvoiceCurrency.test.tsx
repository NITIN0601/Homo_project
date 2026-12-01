// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PostConsultationFeeModal } from "../domains/billing-finance/modals/PostConsultationFeeModal";
import { BillingInvoicesTab } from "../domains/billing-finance/pages/BillingTab";

vi.mock("@core/tenancy", () => ({
  useTenant: () => ({ tenant: {
    id: "clinic", currency: "INR", currencySymbol: "₹",
    doctor: { title: "Doctor", consultationFee: 750 },
  } }),
}));

vi.mock("../core/api/currencyCatalog", () => ({
  loadCurrencyCatalog: async () => ({
    countries: [{ code: "US", name: "United States", currencies: ["USD"] }],
    currencies: [
      { code: "USD", name: "US Dollar", symbol: "$", locale: "en-US", fractionDigits: 2 },
      { code: "INR", name: "Indian Rupee", symbol: "₹", locale: "en-IN", fractionDigits: 2 },
    ],
  }),
  countryCurrency: () => ({ code: "USD", name: "US Dollar", symbol: "$", locale: "en-US" }),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("invoice currency confirmation", () => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const post = vi.fn();

  afterEach(() => {
    act(() => root.render(null));
    post.mockReset();
  });

  async function render() {
    await act(async () => root.render(<PostConsultationFeeModal
      isOpen onClose={vi.fn()} onPostInvoice={post} canOverrideCurrency
      patient={{ id: "p1", name: "Patient", initials: "P", email: "p@example.test", role: "patient", countryCode: "US" }}
    />));
  }

  async function submit() {
    await act(async () => document.querySelector("form")!.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    ));
  }

  it("requires a fresh amount and confirmation for a different currency", async () => {
    post.mockResolvedValue(undefined);
    await render();
    expect(document.body.textContent).toContain("Patient country suggests USD");
    const select = document.querySelector<HTMLSelectElement>("#invoice-currency")!;
    act(() => {
      select.value = "USD";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const amount = document.querySelector<HTMLInputElement>('input[type="number"]')!;
    expect(amount.value).toBe("");
    await submit();
    expect(post).not.toHaveBeenCalled();
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(amount, "120");
      amount.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await submit();
    expect(post).not.toHaveBeenCalled();
    act(() => document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await submit();
    expect(post).toHaveBeenCalledWith(expect.objectContaining({
      amount: 120, currency: "USD", currencyAmountConfirmed: true,
    }));
    expect(document.body.textContent).toContain("posted for Patient");
  });

  it("shows a posting failure instead of reporting success", async () => {
    post.mockRejectedValue(new Error("Billing unavailable"));
    await render();
    await submit();
    expect(document.body.textContent).toContain("Billing unavailable");
    expect(document.body.textContent).not.toContain("posted for Patient");
  });

  it("rejects amounts with more decimals than the selected currency supports", async () => {
    await render();
    const amount = document.querySelector<HTMLInputElement>('input[type="number"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(amount, "1.001");
      amount.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await submit();
    expect(post).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("at most 2 decimal places");
  });

  it("does not display a combined total for invoices in different currencies", async () => {
    const base = {
      patientId: "p1", patientName: "Patient", doctorName: "Doctor", visitDate: "2026-01-01",
      consultationType: "Follow-up Review" as const, status: "pending" as const, issuedAt: "2026-01-01",
    };
    await act(async () => root.render(<BillingInvoicesTab
      invoices={[
        { ...base, id: "inr", amount: 750, currency: "INR", currencySymbol: "₹" },
        { ...base, id: "usd", amount: 120, currency: "USD", currencySymbol: "$" },
      ]}
      patientList={[]} onOpenReconcileModal={vi.fn()} onConfirmPayment={vi.fn()}
      onUpdateStatus={vi.fn()} onOpenPostFeeModal={vi.fn()}
    />));
    expect(document.body.textContent).toContain("See invoices by currency");
    expect(document.body.textContent).not.toContain("₹870");
  });
});
