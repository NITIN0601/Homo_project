import React, { useEffect, useState } from "react";
import { Modal } from "../../../../shared/ui/Modal";
import { Button } from "../../../../shared/ui/Button";
import { BACKEND } from "../../../../core/config";
import { listServerModelProviders, type ServerModelProvider } from "../../api/modelProviders";

type CatalogState =
  | { status: "loading" }
  | { status: "offline" }
  | { status: "error" }
  | { status: "loaded"; providers: ServerModelProvider[] };

const ProviderCatalog: React.FC = () => {
  const [state, setState] = useState<CatalogState>(
    () => BACKEND.ENABLED ? { status: "loading" } : { status: "offline" }
  );

  useEffect(() => {
    if (!BACKEND.ENABLED) return;
    const controller = new AbortController();
    listServerModelProviders(controller.signal).then(
      (providers) => {
        if (!controller.signal.aborted) setState({ status: "loaded", providers });
      },
      () => {
        if (!controller.signal.aborted) setState({ status: "error" });
      }
    );
    return () => controller.abort();
  }, []);

  return (
    <div aria-live="polite">
      {state.status === "loading" && <p>Loading server provider catalog...</p>}
      {state.status === "offline" && <p>The provider catalog requires backend-connected mode.</p>}
      {state.status === "error" && <p role="alert">Could not load the server provider catalog. Check your connection and permissions.</p>}
      {state.status === "loaded" && (
        <ul className="space-y-2" aria-label="Planned model providers">
          {state.providers.map((provider) => (
            <li key={provider.id} className="flex items-center justify-between gap-2 rounded-xl border border-stone-200 p-2">
              <span className="font-bold">{provider.name}</span>
              <span>Unavailable</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

interface VoiceStudioProviderModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const VoiceStudioProviderModal: React.FC<VoiceStudioProviderModalProps> = ({ isOpen, onClose }) => (
  <Modal
    isOpen={isOpen}
    onClose={onClose}
    title="Model settings"
    subtitle="External model providers are unavailable"
    size="md"
    footer={<Button type="button" variant="primary" size="sm" onClick={onClose}>Close</Button>}
  >
    <div className="space-y-3 text-xs text-stone-800">
      <p>These providers are planned but cannot be selected until a server-managed integration is available. Model discovery and browser API keys are disabled.</p>
      {isOpen && <ProviderCatalog />}
      <p>The built-in engine is for synthetic demonstration data only. Do not enter real patient or clinical information.</p>
      <p>The application attempts to remove previously saved browser keys on startup. Rotate any keys that were previously exposed in a browser or frontend build.</p>
    </div>
  </Modal>
);

export default VoiceStudioProviderModal;
