import { apiFetch, USE } from "../../../core/api/client/httpClient";
import type { CustomerFeedback } from "../model/feedback";

export interface PatientFeedbackSubmission {
  rating: number;
  topic: string;
  comments: string;
  recoveryStatus: string;
}

export type FeedbackModerationStatus = Extract<CustomerFeedback["status"], "approved" | "hidden">;

function requireBackend(): void {
  if (!USE) {
    throw new Error("Feedback backend is not configured.");
  }
}

export const feedbackService = {
  submit: async (submission: PatientFeedbackSubmission): Promise<CustomerFeedback> => {
    requireBackend();
    return apiFetch<CustomerFeedback>("/feedback", {
      method: "POST",
      body: JSON.stringify(submission),
    });
  },

  list: async (hospitalId: string): Promise<CustomerFeedback[]> => {
    requireBackend();
    return apiFetch<CustomerFeedback[]>(`/feedback?hospital_id=${encodeURIComponent(hospitalId)}`);
  },

  updateStatus: async (
    hospitalId: string,
    feedbackId: string,
    status: FeedbackModerationStatus,
  ): Promise<CustomerFeedback> => {
    requireBackend();
    return apiFetch<CustomerFeedback>(
      `/feedback/${encodeURIComponent(feedbackId)}?hospital_id=${encodeURIComponent(hospitalId)}`,
      {
        method: "PATCH",
        body: JSON.stringify({ status }),
      },
    );
  },

  delete: async (hospitalId: string, feedbackId: string): Promise<void> => {
    requireBackend();
    await apiFetch<{ status: string }>(
      `/feedback/${encodeURIComponent(feedbackId)}?hospital_id=${encodeURIComponent(hospitalId)}`,
      { method: "DELETE" },
    );
  },
};

export default feedbackService;
