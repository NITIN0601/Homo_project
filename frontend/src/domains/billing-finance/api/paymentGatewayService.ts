import { USE } from "../../../core/api/client/httpClient";
import { USE_MOCK_DATA } from "../../../core/config";
import type { ConsultationInvoice } from "@core/types";

export interface PaymentInitiationParams {
  invoice: ConsultationInvoice;
  paymentMethod: "upi" | "card" | "netbanking" | "cash";
  patientUpiId?: string;
  selectedBank?: string;
  currency?: string;
  amount?: number;
}

export interface PaymentGatewayResult {
  success: boolean;
  orderId: string;
  transactionRef: string;
  gatewayProvider: "razorpay" | "stripe" | "mock_gateway";
  submittedAt: string;
  paidAt?: string;
  method: string;
  signature?: string;
}

export class PaymentCancelledError extends Error {
  constructor(message = "Payment checkout was cancelled by the user") {
    super(message);
    this.name = "PaymentCancelledError";
  }
}

export class PaymentFailedError extends Error {
  constructor(message = "Payment gateway processing failed") {
    super(message);
    this.name = "PaymentFailedError";
  }
}

/**
 * Enterprise Payment Gateway Client
 * Simulates payments in mock mode. Real payments require server-side verification.
 */
export const paymentGatewayService = {
  async processPayment(params: PaymentInitiationParams): Promise<PaymentGatewayResult> {
    const { paymentMethod, selectedBank } = params;
    if (USE || !USE_MOCK_DATA) {
      throw new PaymentFailedError("Online payments are unavailable until server-side payment verification is configured.");
    }

    const orderId = `order_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
    const cryptoBuffer = new Uint32Array(2);
    if (typeof window !== "undefined" && window.crypto?.getRandomValues) {
      window.crypto.getRandomValues(cryptoBuffer);
    } else {
      cryptoBuffer[0] = Math.floor(Math.random() * 1000000);
      cryptoBuffer[1] = Math.floor(Math.random() * 1000000);
    }

    const secureRefNum = `${cryptoBuffer[0].toString().padStart(6, "0")}${cryptoBuffer[1].toString().padStart(4, "0")}`;
    const transactionRef = paymentMethod === "upi"
      ? `UPI-${secureRefNum}-IN`
      : paymentMethod === "card"
        ? `CARD-AUTH-${secureRefNum}`
        : `NB-${(selectedBank || "BANK").replace(/[^A-Za-z0-9]/g, "").toUpperCase()}-${secureRefNum}`;

    return {
      success: true,
      orderId,
      transactionRef,
      gatewayProvider: "mock_gateway",
      submittedAt: new Date().toISOString(),
      method: paymentMethod.toUpperCase(),
    };
  },
};

export default paymentGatewayService;
