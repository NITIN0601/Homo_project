import React, { useEffect, useState } from "react";
import { api } from "@app/api/apiServiceFacade";
import type { BookingPolicies as Policies, BookingPolicyAcceptance } from "../api/schedulingService";

interface Props {
  hospitalId: string;
  onChange: (acceptance: (BookingPolicyAcceptance & { hospital_id: string }) | null) => void;
}

export const BookingPolicies: React.FC<Props> = ({ hospitalId, onChange }) => {
  const [policies, setPolicies] = useState<Policies | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [opened, setOpened] = useState({ terms: false, privacy: false });
  const [accepted, setAccepted] = useState({ terms: false, privacy: false });

  useEffect(() => {
    const controller = new AbortController();
    setPolicies(null);
    setError("");
    setOpened({ terms: false, privacy: false });
    setAccepted({ terms: false, privacy: false });
    onChange(null);
    api.appointments.getBookingPolicies(hospitalId, controller.signal).then((result) => {
      if (!controller.signal.aborted) {
        setPolicies(result);
        if (result.already_accepted) {
          setAccepted({ terms: true, privacy: true });
          onChange({ hospital_id: result.hospital_id, version: result.version, terms_accepted: true, privacy_accepted: true });
        }
      }
    }).catch((reason: unknown) => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Policies could not be loaded.");
    });
    return () => controller.abort();
  }, [hospitalId, attempt, onChange]);

  const updateAcceptance = (key: "terms" | "privacy", checked: boolean) => {
    const next = { ...accepted, [key]: checked };
    setAccepted(next);
    onChange(policies && next.terms && next.privacy ? {
      hospital_id: policies.hospital_id,
      version: policies.version,
      terms_accepted: true,
      privacy_accepted: true,
    } : null);
  };

  return (
    <section className="bg-white rounded-2xl p-5 space-y-4" aria-labelledby="booking-policies-heading">
      <h2 id="booking-policies-heading" className="font-bold text-stone-900">Booking policies</h2>
      <p className="text-sm text-stone-600">
        {policies?.already_accepted ? "You previously accepted these policies. You can review them below." :
          "Open and review both documents, then accept each to book."}
      </p>
      {error ? (
        <div role="alert" className="text-sm text-rose-700">
          <p>{error}</p>
          <button type="button" className="underline mt-2" onClick={() => setAttempt((value) => value + 1)}>
            Retry loading policies
          </button>
        </div>
      ) : !policies ? <p role="status">Loading policies...</p> : (
        (["terms", "privacy"] as const).map((key) => (
          <div key={key} className="space-y-2 border border-stone-200 rounded-xl p-3">
            <details onToggle={(event) => {
              if (event.currentTarget.open) setOpened((value) => ({ ...value, [key]: true }));
            }}>
              <summary className="font-semibold cursor-pointer">
                {key === "terms" ? "Terms and conditions" : "Privacy policy"}
              </summary>
              <div className="whitespace-pre-wrap text-sm text-stone-700 mt-3">{policies[key]}</div>
            </details>
            <a
              href={key === "terms" ? "/terms" : "/privacy-policy"}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-block text-sm text-emerald-700 underline underline-offset-2"
            >
              {key === "terms" ? "View clinic Terms and Conditions" : "View clinic Privacy Policy"} (opens in a new tab)
            </a>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={accepted[key]} disabled={!opened[key] && !accepted[key]}
                onChange={(event) => updateAcceptance(key, event.target.checked)} />
              <span>I accept the {key === "terms" ? "terms and conditions" : "privacy policy"}.</span>
            </label>
          </div>
        ))
      )}
    </section>
  );
};
