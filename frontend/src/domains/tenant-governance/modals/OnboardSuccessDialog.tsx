import React from "react";
import type { HospitalTenantConfig, HospitalDoctor } from "@core/types/tenant";
import { Modal } from "../../../shared/ui/Modal";
import { Button } from "../../../shared/ui/Button";
import { useToast } from "@shared/ui";
import { USE_MOCK_DATA } from "@core/config";

export interface OnboardSuccessResult {
  hospital: HospitalTenantConfig;
  doctor: HospitalDoctor;
  inviteUrl: string;
  emailDelivery?: { status?: string };
}

export interface OnboardSuccessDialogProps {
  result: OnboardSuccessResult | null;
  onClose: () => void;
  onPreviewHospital: (hospital: HospitalTenantConfig) => void;
}

export const OnboardSuccessDialog: React.FC<OnboardSuccessDialogProps> = ({
  result,
  onClose,
  onPreviewHospital,
}) => {
  const toast = useToast();

  if (!result) return null;

  const handleCopyInvite = () => {
    navigator.clipboard.writeText(result.inviteUrl);
    toast.success("Doctor invite link copied to clipboard!");
  };

  return (
    <Modal
      isOpen={Boolean(result)}
      onClose={onClose}
      size="md"
      title="Hospital Onboarding Submitted"
      subtitle={`${result.hospital.name}: lead doctor ${result.doctor.name}.`}
      footer={
        <div className="flex items-center justify-end gap-2 w-full">
          <Button variant="secondary" size="sm" onClick={onClose}>
            Close
          </Button>
          <Button
            variant="primary"
            size="sm"
            className="bg-indigo-600 hover:bg-indigo-500 text-white"
            onClick={() => {
              onPreviewHospital(result.hospital);
              onClose();
            }}
          >
            {USE_MOCK_DATA ? "Preview Hospital" : "Preview Hospital Profile"} →
          </Button>
        </div>
      }
    >
      <div className="space-y-4 py-2">
        <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-800 flex items-center justify-center text-2xl mx-auto shadow-inner">
          ✓
        </div>

        <div className="p-4 bg-stone-50 rounded-2xl border border-stone-200 space-y-3 text-xs">
          <div className="flex items-center justify-between pb-2 border-b border-stone-200">
            <span className="text-stone-500 font-bold">Doctor Login Email:</span>
            <strong className="text-stone-900 font-mono">{result.doctor.email || result.hospital.contact.email}</strong>
          </div>
          <div>
            <span className="text-stone-500 font-bold block mb-1">Doctor Activation / Invite Link:</span>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={result.inviteUrl || "Invite link unavailable"}
                className="flex-1 bg-white border border-stone-200 rounded-xl px-2.5 py-1.5 text-xs font-mono text-stone-700 select-all"
              />
              <button
                type="button"
                onClick={handleCopyInvite}
                disabled={!result.inviteUrl}
                className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold cursor-pointer shrink-0"
              >
                Copy
              </button>
            </div>
          </div>
          <p className="text-[11px] text-stone-500">
            Email delivery status: {result.emailDelivery?.status || "not reported"}.
          </p>
          {!USE_MOCK_DATA && (
            <p className="text-[11px] text-amber-700">
              A lead doctor profile was created, but no doctor account or invitation was created.
              A separate application and database have not been provisioned.
            </p>
          )}
        </div>
      </div>
    </Modal>
  );
};

