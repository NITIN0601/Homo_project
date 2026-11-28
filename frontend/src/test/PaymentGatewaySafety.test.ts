import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConsultationInvoice } from "../core/types";

const config = vi.hoisted(() => ({ backendEnabled: true }));
vi.mock("../core/api/client/httpClient", () => ({
  get USE() { return config.backendEnabled; },
}));

import { paymentGatewayService } from "../domains/billing-finance/api/paymentGatewayService";

const invoice: ConsultationInvoice = {
  id: "invoice-1",
  patientId: "patient-1",
  patientName: "Test Patient",
  doctorName: "Test Doctor",
  visitDate: "2026-01-01",
  amount: 500,
  consultationType: "In-Person Hospital Visit",
  status: "pending",
  issuedAt: "2026-01-01",
};

afterEach(() => {
  config.backendEnabled = true;
  vi.unstubAllGlobals();
});

describe("payment gateway safety", () => {
  it("fails closed in real-data mode instead of reporting a simulated success", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(paymentGatewayService.processPayment({ invoice, paymentMethod: "upi" }))
      .rejects.toThrow("Online payments are unavailable");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps payment simulation available in mock mode", async () => {
    config.backendEnabled = false;
    const result = await paymentGatewayService.processPayment({ invoice, paymentMethod: "upi" });
    expect(result.success).toBe(true);
    expect(result.gatewayProvider).toBe("mock_gateway");
  });
});
