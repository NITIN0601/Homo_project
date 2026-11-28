import React, { useState } from "react";
import { useAuth } from "@app/store";
import { useTenant } from "@core/tenancy";
import { USE_MOCK_DATA } from "@core/config";
import type { VisitSummaryRecord } from "@core/types";
import {
  getCustomerFeedbackStorageKey,
  INITIAL_CUSTOMER_FEEDBACKS,
  isCustomerFeedbackList,
  type CustomerFeedback,
} from "../model/feedback";
import { feedbackService } from "../api/feedbackService";
import { HOSPITAL, DOCTOR } from "../../../core/config";
import { isValidGoogleReviewUrl } from "../../../core/tenancy/googleReviewLinks";
import { formatDateTime } from "../../../shared/utils/format";
import { Button, Textarea } from "../../../shared/ui";

interface PatientFeedbackTabProps {
  medicalFile: {
    patientName: string;
    visits: VisitSummaryRecord[];
  };
  patientId: string;
  onTabSwitch: (tab: "records" | "payments" | "feedback") => void;
  navigateTo: (page: any) => void;
}

export const PatientFeedbackTab: React.FC<PatientFeedbackTabProps> = ({
  medicalFile,
  patientId,
  onTabSwitch,
  navigateTo,
}) => {
  const { authUser } = useAuth();
  const { tenant } = useTenant();

  const [feedbackRating, setFeedbackRating] = useState<number>(5);
  const [feedbackStatus, setFeedbackStatus] = useState<string>("Significantly Better");
  const [feedbackTopic, setFeedbackTopic] = useState<string>("topic: Consultation & Diagnosis");
  const [feedbackComments, setFeedbackComments] = useState<string>("");
  const [feedbackSubmitted, setFeedbackSubmitted] = useState<boolean>(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedbackError(null);
    if (!authUser || !patientId || authUser.id !== patientId) {
      setFeedbackError("Sign in to the patient account before submitting feedback.");
      return;
    }

    try {
      if (USE_MOCK_DATA) {
        const newFeedback: CustomerFeedback = {
          id: `fb-${Date.now()}`,
          patientId: authUser.id,
          patientName: authUser.name || medicalFile.patientName,
          patientEmail: authUser.email,
          rating: feedbackRating,
          status: "pending",
          topic: feedbackTopic,
          comments: feedbackComments.trim(),
          recoveryStatus: feedbackStatus,
          submittedAt: formatDateTime(),
        };
        const storageKey = getCustomerFeedbackStorageKey(tenant.id);
        const existingRaw = localStorage.getItem(storageKey);
        const demoFeedback = tenant.id === "agastya" ? INITIAL_CUSTOMER_FEEDBACKS : [];
        const stored: unknown = existingRaw ? JSON.parse(existingRaw) : demoFeedback;
        if (!isCustomerFeedbackList(stored)) {
          throw new Error("Stored feedback has an invalid format.");
        }
        localStorage.setItem(storageKey, JSON.stringify([newFeedback, ...stored]));
      } else {
        await feedbackService.submit({
          rating: feedbackRating,
          topic: feedbackTopic,
          comments: feedbackComments.trim(),
          recoveryStatus: feedbackStatus,
        });
      }
      setFeedbackSubmitted(true);
    } catch (error) {
      console.error("Could not submit patient feedback.", error);
      setFeedbackError(error instanceof Error ? error.message : "Feedback could not be submitted.");
    }
  };
  const googleReviewUrl = tenant.contact.googleReviewUrl || "";
  const showGoogleReviewLink =
    tenant.features.enableGoogleReviews &&
    isValidGoogleReviewUrl(googleReviewUrl) &&
    Boolean(googleReviewUrl.trim());

  return (
    <div className="space-y-6 animate-fadeIn">
      {/* Header Card */}
      <div className="bg-gradient-to-br from-purple-950 via-stone-900 to-emerald-950 text-white rounded-3xl p-6 card-shadow space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-purple-800/40 pb-4">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-purple-500/20 border-2 border-purple-400/40 flex items-center justify-center font-bold text-2xl text-purple-300">
              🩺
            </div>
            <div>
              <h2 className="text-lg font-bold">Post-Consultation Care & Patient Feedback</h2>
              <p className="text-purple-200/70 text-xs">
                Your subjective observations guide clinical remedy adjustments and potency titration
              </p>
            </div>
          </div>
          <div className="text-right">
            <span className="text-[10px] font-bold text-purple-300/70 uppercase tracking-widest">Attending Physician</span>
            <p className="font-bold text-xs text-white">{tenant?.doctor?.name || DOCTOR.NAME}</p>
            <p className="text-[11px] text-purple-300 font-medium">{tenant?.doctor?.title || DOCTOR.TITLE}</p>
          </div>
        </div>

        {/* Next Scheduled Follow-up Banner */}
        <div className="bg-white/10 rounded-2xl p-4 border border-white/15 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded-full bg-emerald-400 text-stone-950 text-[10px] font-black uppercase tracking-wider">
                Next Follow-up Due
              </span>
              <span className="text-white font-mono text-sm font-bold">
                {medicalFile.visits[0]?.followUpDate || "Within 14–21 Days"}
              </span>
            </div>
            <p className="text-xs text-purple-200/80">
              A timely follow-up assessment is vital in classical homoeopathy to evaluate the medicinal action plane.
            </p>
          </div>
          <Button
            variant="purple"
            size="sm"
            onClick={() => navigateTo("appointments")}
          >
            <span>📅</span> Schedule Next Follow-up
          </Button>
        </div>
      </div>

      {/* Feedback & Symptom Progression Form */}
      <div className="bg-white rounded-3xl p-6 card-shadow border border-stone-200 space-y-6">
        <div className="border-b border-stone-100 pb-4">
          <h3 className="text-base font-bold text-stone-900 flex items-center gap-2">
            <span>💬</span>
            <span>Submit Treatment Response & Doctor Feedback</span>
          </h3>
          <p className="text-xs text-stone-500 mt-0.5">
            {USE_MOCK_DATA
              ? "Demo mode: feedback is stored in this browser for this clinic only."
              : "Your private feedback is sent to this clinic for review. It is not posted to Google."}
          </p>
        </div>

        {showGoogleReviewLink && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blue-200 bg-blue-50 p-4">
            <p className="text-sm text-blue-950">
              Want to leave a separate public review? You will write and submit it directly on Google.
            </p>
            <a
              href={googleReviewUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-xl bg-blue-700 px-4 py-2 text-sm font-bold text-white hover:bg-blue-800"
            >
              Write a Google review
            </a>
          </div>
        )}

        {feedbackSubmitted ? (
          <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-6 text-center space-y-4 animate-fadeIn">
            <div className="w-14 h-14 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center text-2xl mx-auto">
              ✓
            </div>
            <h4 className="text-base font-bold text-emerald-900">
              {USE_MOCK_DATA ? "Feedback Saved in Demo Mode" : "Feedback Submitted"}
            </h4>
            <p className="text-xs text-emerald-800 max-w-md mx-auto leading-relaxed">
              {USE_MOCK_DATA
                ? "Thank you. Your feedback is stored only in this browser and has not been sent to the clinic."
                : `Thank you. Your private feedback was sent to ${tenant.name} for review. It was not copied to Google.`}
            </p>

            <div className="pt-2 flex flex-wrap justify-center gap-3">
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setFeedbackSubmitted(false);
                  setFeedbackComments("");
                  setFeedbackError(null);
                }}
              >
                Submit Additional Observation
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => onTabSwitch("records")}
              >
                View Prescription Records
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-6 text-xs">
            {feedbackError && (
              <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-rose-800">
                {feedbackError}
              </p>
            )}
            {/* Consultation Rating */}
            <div className="space-y-2">
              <label className="font-bold text-stone-800 uppercase tracking-wider text-[11px] block">
                Overall Consultation & Care Experience (Star Rating)
              </label>
              <div className="flex items-center gap-2">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setFeedbackRating(star)}
                    className={`text-2xl transition-transform hover:scale-125 cursor-pointer ${star <= feedbackRating ? "text-amber-400" : "text-stone-300"
                      }`}
                    title={`${star} Star${star > 1 ? "s" : ""}`}
                  >
                    ★
                  </button>
                ))}
                <span className="text-xs font-bold text-stone-600 ml-2">
                  {feedbackRating === 5
                    ? "5/5 — Excellent Care"
                    : feedbackRating === 4
                      ? "4/5 — Very Good"
                      : feedbackRating === 3
                        ? "3/5 — Satisfactory"
                        : feedbackRating === 2
                          ? "2/5 — Needs Improvement"
                          : "1/5 — Unsatisfactory"}
                </span>
              </div>
            </div>

            {/* Structured Review Topics */}
            <div className="space-y-2">
              <label className="font-bold text-stone-800 uppercase tracking-wider text-[11px] block">
                Feedback Topic Category
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {[
                  { id: "topic: Consultation & Diagnosis", label: "Consultation & Diagnosis", emoji: "🩺" },
                  { id: "topic: Remedy Effectiveness & Recovery", label: "Remedy & Recovery", emoji: "🌿" },
                  { id: "topic: Hospital Experience & Scheduling", label: "Hospital Experience & Delivery", emoji: "🏥" },
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setFeedbackTopic(item.id)}
                    className={`p-3 rounded-2xl text-left border transition-all cursor-pointer ${feedbackTopic === item.id
                        ? "bg-emerald-50 border-emerald-600 ring-2 ring-emerald-200 text-emerald-950 font-bold"
                        : "bg-stone-50 border-stone-200 text-stone-700 hover:bg-stone-100"
                      }`}
                  >
                    <div className="flex items-center gap-1.5 font-bold text-xs">
                      <span>{item.emoji}</span>
                      <span>{item.label}</span>
                    </div>
                    <span className="text-[10px] text-stone-400 font-mono mt-0.5 block">{item.id}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Symptom Progression / Recovery Tracker */}
            <div className="space-y-2">
              <label className="font-bold text-stone-800 uppercase tracking-wider text-[11px] block">
                Symptom Progression Since Remedy Administration
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {[
                  { label: "Completely Resolved", icon: "✨", desc: "All symptoms vanished" },
                  { label: "Significantly Better", icon: "📈", desc: "Noticeable relief (>70%)" },
                  { label: "Mild Improvement", icon: "🌱", desc: "Slight relief, ongoing" },
                  { label: "No Noticeable Change", icon: "⚖️", desc: "Symptoms steady" },
                  { label: "Initial Aggravation", icon: "⚡", desc: "Brief homoeopathic flare" },
                  { label: "Symptoms Worsened", icon: "⚠️", desc: "Requires urgent review" },
                ].map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => setFeedbackStatus(item.label)}
                    className={`p-3 rounded-2xl text-left border transition-all cursor-pointer ${feedbackStatus === item.label
                        ? "bg-purple-50 border-purple-500 ring-2 ring-purple-200 text-purple-950 font-bold"
                        : "bg-stone-50 border-stone-200 text-stone-700 hover:bg-stone-100"
                      }`}
                  >
                    <div className="flex items-center gap-1.5 text-sm">
                      <span>{item.icon}</span>
                      <span className="font-bold">{item.label}</span>
                    </div>
                    <p className="text-[10px] text-stone-500 mt-1">{item.desc}</p>
                  </button>
                ))}
              </div>
            </div>

            {/* Subjective Comments with Topic Placeholder */}
            <div className="space-y-1.5">
              <Textarea
                label={`Comments & Observations for ${tenant.doctor.name || HOSPITAL.DOCTOR_NAME}`}
                rows={4}
                value={feedbackComments}
                onChange={(e) => setFeedbackComments(e.target.value)}
                placeholder={
                  feedbackTopic === "topic: Consultation & Diagnosis"
                    ? "topic: Consultation & Diagnosis <Please enter your comments on physician attention, question thoroughness, and diagnostic clarity...>"
                    : feedbackTopic === "topic: Remedy Effectiveness & Recovery"
                      ? "topic: Remedy Effectiveness & Recovery <Please enter your comments on homoeopathic remedy response, symptom relief, energy, or sleep...>"
                      : "topic: Hospital Experience & Scheduling <Please enter your comments on punctuality, staff assistance, hospital hygiene, and medicine courier speed...>"
                }
                helperText="Include any specific symptom timelines, medication observations, or feedback for doctor review."
              />
            </div>

            {/* Immediate WhatsApp Emergency Option */}
            <div className="p-3 bg-stone-50 rounded-2xl border border-stone-200 flex flex-wrap items-center justify-between gap-3 text-stone-600">
              <span className="text-[11px]">
                Need urgent medical guidance before your follow-up date?
              </span>
              <a
                href={`https://wa.me/${(tenant.contact.phone || HOSPITAL.PHONE_TEL).replace(/[^0-9]/g, "")}?text=Hello%20Doctor,%20this%20is%20regarding%20my%20recent%20consultation`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-emerald-700 font-bold text-xs hover:underline flex items-center gap-1"
              >
                <span>💬 Chat on WhatsApp</span>
                <span>→</span>
              </a>
            </div>

            {/* Submit Action */}
            <div className="flex justify-end gap-3 pt-2">
              <Button
                type="submit"
                variant="purple"
                size="md"
              >
                <span className="flex items-center gap-1.5 font-bold">
                  <span>📨</span> {USE_MOCK_DATA ? "Save Demo Feedback" : "Submit Private Feedback"}
                </span>
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};

export default PatientFeedbackTab;

