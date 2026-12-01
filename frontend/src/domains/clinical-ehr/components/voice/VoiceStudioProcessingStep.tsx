import React from "react";
import { LANGUAGE_LABELS } from "../../api/voiceStudio";

interface VoiceStudioProcessingStepProps {
  selectedLanguage: string;
}

export const VoiceStudioProcessingStep: React.FC<VoiceStudioProcessingStepProps> = ({
  selectedLanguage,
}) => {
  return (
    <div className="py-16 text-center space-y-5">
      <div className="w-16 h-16 border-4 border-purple-200 border-t-purple-700 rounded-full animate-spin mx-auto" />
      <div>
        <h3 className="font-extrabold text-base text-stone-800">
          Preparing Synthetic Sample…
        </h3>
        <p className="text-xs text-stone-500 mt-1">
          No audio transcription or live model request is performed ({LANGUAGE_LABELS[selectedLanguage]}).
        </p>
      </div>

      {/* 2-Step Pipeline Status */}
      <div className="max-w-md mx-auto bg-stone-50 border border-stone-200 rounded-2xl p-4 text-left space-y-2.5 text-xs">
        <div className="flex items-center gap-2 text-stone-700">
          <span className="w-2.5 h-2.5 rounded-full bg-purple-600 animate-ping" />
          <span>
            <strong>Step 1:</strong> Select a fixed sample.
          </span>
        </div>
        <div className="flex items-center gap-2 text-stone-700">
          <span className="w-2.5 h-2.5 rounded-full bg-indigo-600 animate-pulse" />
          <span>
            <strong>Step 2:</strong> Prepare a local demonstration draft.
          </span>
        </div>
      </div>
    </div>
  );
};

export default VoiceStudioProcessingStep;

