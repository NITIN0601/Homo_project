import { apiFetch, USE } from "../../../core/api/client/httpClient";
import { STORAGE_KEYS } from "../../../core/config";
import type { ConsultationInvoice } from "@core/types";

export const billingService = {
  invoices: {
    getAll: async (): Promise<ConsultationInvoice[]> => {
      if (USE) return apiFetch<ConsultationInvoice[]>("/consultation-invoices");
      const raw = localStorage.getItem(STORAGE_KEYS.CONSULTATION_INVOICES);
      return raw ? JSON.parse(raw) : [];
    },
    create: async (invoice: ConsultationInvoice): Promise<ConsultationInvoice> => {
      if (!USE) return invoice;
      return apiFetch<ConsultationInvoice>("/consultation-invoices", {
        method: "POST",
        body: JSON.stringify({ ...invoice, description: invoice.notes || invoice.consultationType }),
      });
    },
    update: async (invoiceId: string, updates: Partial<ConsultationInvoice>) => {
      if (!USE) return updates;
      return apiFetch(`/consultation-invoices/${invoiceId}`, {
        method: "PUT",
        body: JSON.stringify(updates),
      });
    },
  },
};

export default billingService;
