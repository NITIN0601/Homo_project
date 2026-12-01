import React, { useEffect, useRef, useState } from "react";
import { getCooldownStatus } from "../api/imageUploadPipeline";

interface CooldownStatusProps {
  onCooldownChange: (isActive: boolean) => void;
}

export const CooldownStatus: React.FC<CooldownStatusProps> = ({ onCooldownChange }) => {
  const [remainingSeconds, setRemainingSeconds] = useState(
    () => getCooldownStatus().remainingSeconds,
  );
  const previousActiveRef = useRef<boolean | null>(null);

  useEffect(() => {
    const refresh = () => {
      const { remainingSeconds: remaining } = getCooldownStatus();
      setRemainingSeconds((current) => current === remaining ? current : remaining);

      const isActive = remaining > 0;
      if (previousActiveRef.current !== isActive) {
        previousActiveRef.current = isActive;
        onCooldownChange(isActive);
      }
    };

    refresh();
    const timer = setInterval(refresh, 1000);
    return () => clearInterval(timer);
  }, [onCooldownChange]);

  return remainingSeconds > 0 ? (
    <div className="bg-amber-50 border border-amber-200 p-3 rounded-2xl flex items-center gap-3 text-amber-900 text-xs font-semibold">
      <span className="text-xl animate-spin">⏳</span>
      <div>
        <p className="font-bold">Anti-Spam Cooldown Active</p>
        <p className="text-[11px] text-amber-700">
          Please wait <strong>{remainingSeconds}s</strong> before uploading another photo to protect Admin PC storage.
        </p>
      </div>
    </div>
  ) : (
    <div className="bg-emerald-50 border border-emerald-200 p-2.5 rounded-xl text-emerald-900 text-[11px] flex items-center gap-2">
      <span>🛡️</span>
      <span><strong>Anti-Spam Active:</strong> Deduplication prevents identical camera snapshots.</span>
    </div>
  );
};
