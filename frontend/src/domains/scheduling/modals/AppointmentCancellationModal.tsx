import React, { useRef, useState } from "react";
import { Modal, Button } from "../../../shared/ui";

interface AppointmentCancellationModalProps {
  isOpen: boolean;
  appointmentId: string | null;
  onClose: () => void;
  onConfirmCancel: (appointmentId: string) => Promise<void>;
}

export const AppointmentCancellationModal: React.FC<AppointmentCancellationModalProps> = ({
  isOpen,
  appointmentId,
  onClose,
  onConfirmCancel,
}) => {
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState("");
  const savingRef = useRef(false);

  if (!appointmentId) return null;

  const handleClose = () => {
    if (savingRef.current) return;
    setError("");
    onClose();
  };

  const handleConfirm = async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    setIsSaving(true);
    setError("");
    try {
      await onConfirmCancel(appointmentId);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to cancel the appointment.");
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title="Cancel Patient Appointment"
      subtitle="Confirm the appointment cancellation."
      size="sm"
      footer={
        <div className="flex justify-end gap-2 w-full">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleClose}
            disabled={isSaving}
          >
            Keep Appointment
          </Button>
          <Button
            type="button"
            variant="danger"
            size="sm"
            onClick={handleConfirm}
            isLoading={isSaving}
          >
            Confirm Cancellation
          </Button>
        </div>
      }
    >
      <div className="p-4 sm:p-6 space-y-4 text-xs">
        <p>Cancellation reasons are not currently recorded.</p>
        {error && <p role="alert" className="text-rose-700">{error}</p>}
      </div>
    </Modal>
  );
};

export default AppointmentCancellationModal;
