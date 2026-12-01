import React, { useState } from "react";
import type { HospitalTenantConfig, HospitalFeatures, AdminCustomizationPolicy } from "@core/types/tenant";
import { Modal } from "../../../shared/ui/Modal";
import { Button } from "../../../shared/ui/Button";
import { FeatureToggleGroup } from "../components/FeatureToggleGroup";
import { AdminCustomizationPolicyFields } from "../components/AdminCustomizationPolicyFields";
import { useToast } from "@shared/ui";
import { USE_MOCK_DATA } from "../../../core/config";

export interface ManageFeaturesModalProps {
  isOpen: boolean;
  onClose: () => void;
  hospital: HospitalTenantConfig | null;
  onSave: (features: HospitalFeatures, policy: AdminCustomizationPolicy) => Promise<void> | void;
}

interface ManageFeaturesBodyProps {
  isOpen: boolean;
  hospital: HospitalTenantConfig;
  onClose: () => void;
  onSave: (features: HospitalFeatures, policy: AdminCustomizationPolicy) => Promise<void> | void;
}

const ManageFeaturesBody: React.FC<ManageFeaturesBodyProps> = ({ isOpen, hospital, onClose, onSave }) => {
  const [features, setFeatures] = useState<HospitalFeatures>(() => ({ ...hospital.features, ...hospital.featureLimits }));
  const [policy, setPolicy] = useState<AdminCustomizationPolicy>(() =>
    hospital.adminCustomization || { enabled: false, sections: [], features: [] }
  );
  const [isSaving, setIsSaving] = useState(false);
  const toast = useToast();

  const handleToggle = (key: keyof HospitalFeatures, value: boolean) => {
    setFeatures((prev) => ({ ...prev, [key]: value }));
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      await onSave(features, policy);
      onClose();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save feature permissions.");
    } finally {
      setIsSaving(false);
    }
  };

  const actions = (
      <div className="flex flex-wrap items-center justify-end gap-2 w-full">
        <Button variant="ghost" size="sm" onClick={onClose} disabled={isSaving}>
          Cancel
        </Button>
        <Button
          variant="primary"
          size="md"
          onClick={handleSave}
          disabled={isSaving}
          className="bg-indigo-600 hover:bg-indigo-500 text-white"
        >
          {isSaving ? "Saving..." : "Save Feature Governance →"}
        </Button>
      </div>
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      size="lg"
      title={`Feature Enablement & Governance: ${hospital.name}`}
      subtitle={`Super Admin Master Control: Enable or disable Hospital features, Doctor clinical capabilities, and Patient portal visibility for ${hospital.name}.`}
      footer={actions}
    >
      <div className="space-y-4 py-2">
        <label className="flex items-start gap-3 rounded-xl border border-indigo-200 bg-indigo-50 p-4 text-sm">
          <input
            type="checkbox"
            checked={features.enableAIGovernance === true}
            disabled={USE_MOCK_DATA}
            onChange={(event) => handleToggle("enableAIGovernance", event.target.checked)}
          />
          <span>
            <strong>AI Governance</strong>
            <span className="block text-xs">
              {USE_MOCK_DATA ? "Requires a backend-connected session." : "Allow this partner to manage AI metadata and use available AI features. Live providers remain unavailable."}
            </span>
          </span>
        </label>
        <FeatureToggleGroup features={features} onChange={handleToggle} category="all" />
        <AdminCustomizationPolicyFields value={policy} onChange={setPolicy} />
      </div>
    </Modal>
  );
};

export const ManageFeaturesModal: React.FC<ManageFeaturesModalProps> = ({
  isOpen,
  onClose,
  hospital,
  onSave,
}) => {
  if (!hospital) return null;

  return (
    <ManageFeaturesBody
      key={hospital.id}
      isOpen={isOpen}
      hospital={hospital}
      onClose={onClose}
      onSave={onSave}
    />
  );
};
