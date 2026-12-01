import React, { useState, useRef, useEffect, useMemo } from "react";
import { Modal } from "../../../../shared/ui/Modal";
import type { UserProfile, HomeopathicRemedySuggestion } from "@core/types";
import { useClinical } from "@app/store";
import { useToast } from "@shared/ui";
import { MOCK_ACCOUNTS } from "../../../../mocks";
import { VOICE_STUDIO, WHATSAPP, USE_MOCK_DATA } from "../../../../core/config";
import {
  transcribeAudioFile,
  parseConsultationTextWithLLM,
  buildApprovedVisitRecord,
  getPatientVisibleCaseRecord,
  runVoiceStudioEvaluationHarness,
  type StructuredConsultationDraft,
  type VoiceStudioBenchmarkReport,
} from "../../api/voiceStudio";
import { modelProviderManager } from "../../api/modelProviders";

import VoiceStudioRecordStep from "./VoiceStudioRecordStep";
import VoiceStudioProcessingStep from "./VoiceStudioProcessingStep";
import VoiceStudioReviewStep from "./VoiceStudioReviewStep";
import VoiceStudioEvaluationDrawer from "./VoiceStudioEvaluationDrawer";
import VoiceStudioProviderModal from "./VoiceStudioProviderModal";

interface AdminVoiceStudioModalProps {
  patient: UserProfile;
  isOpen: boolean;
  onClose: () => void;
}

type StudioStep = "record" | "processing" | "review" | "approved";

export const AdminVoiceStudioModal: React.FC<AdminVoiceStudioModalProps> = ({
  patient,
  isOpen,
  onClose,
}) => {
  const { visitSummaries, addVisitSummary } = useClinical();
  const toast = useToast();

  const registeredPatients = useMemo(() => {
    const map = new Map<string, UserProfile>();
    if (USE_MOCK_DATA) {
      Object.values(MOCK_ACCOUNTS)
        .map((a) => a.profile)
        .filter((p) => p.role === "patient")
        .forEach((p) => map.set(p.id, p));
    }
    Object.entries(visitSummaries).forEach(([pid, file]) => {
      if (!map.has(pid)) {
        map.set(pid, {
          id: pid,
          name: file.patientName,
          initials: file.patientName.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2),
          email: `${pid}@example.com`,
          role: "patient",
          phone: "+91 98123 45678",
        });
      }
    });
    if (patient && !map.has(patient.id)) {
      map.set(patient.id, patient);
    }
    return Array.from(map.values());
  }, [visitSummaries, patient]);

  const [selectedPatientId, setSelectedPatientId] = useState<string>(patient?.id || "usr-001");

  useEffect(() => {
    if (patient?.id) {
      setSelectedPatientId(patient.id);
    }
  }, [patient?.id]);

  const currentPatient = useMemo(() => {
    return registeredPatients.find((p) => p.id === selectedPatientId) || patient;
  }, [registeredPatients, selectedPatientId, patient]);

  const [step, setStep] = useState<StudioStep>("record");
  const [selectedLanguage, setSelectedLanguage] = useState<string>(VOICE_STUDIO.DEFAULT_LANGUAGE);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);

  const [draft, setDraft] = useState<StructuredConsultationDraft | null>(null);
  const [detectedLang, setDetectedLang] = useState<string>(VOICE_STUDIO.DEFAULT_LANGUAGE);
  const [detectedLangLabel, setDetectedLangLabel] = useState<string>("");

  const [editDiagnosis, setEditDiagnosis] = useState("");
  const [editRemedies, setEditRemedies] = useState<HomeopathicRemedySuggestion[]>([]);
  const [editAdvice, setEditAdvice] = useState("");
  const [editDoctorNotes, setEditDoctorNotes] = useState("");

  const [shareRemedy, setShareRemedy] = useState(true);
  const [shareModalities, setShareModalities] = useState(true);
  const [shareAdvice, setShareAdvice] = useState(true);
  const [shareMentalState, setShareMentalState] = useState(false);
  const [shareMiasm, setShareMiasm] = useState(false);
  const [shareClinicalNotes, setShareClinicalNotes] = useState(false);
  const [sendWhatsApp, setSendWhatsApp] = useState(true);
  const [sendEmail, setSendEmail] = useState(true);

  const [reviewTab, setReviewTab] = useState<"form" | "json">("form");
  const [jsonViewMode, setJsonViewMode] = useState<"admin-full" | "patient-filtered">("admin-full");
  const [copiedJson, setCopiedJson] = useState(false);

  const [harnessReport, setHarnessReport] = useState<VoiceStudioBenchmarkReport | null>(null);
  const [isHarnessRunning, setIsHarnessRunning] = useState(false);
  const [showHarnessDrawer, setShowHarnessDrawer] = useState(false);

  const [showProviderModal, setShowProviderModal] = useState(false);
  const activeModelId = modelProviderManager.getActiveModelId();

  const timerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isExplicitMode = selectedLanguage !== "auto";

  const startRecording = () => {
    setIsRecording(true);
    setRecordingSeconds(0);
    setAudioBlob(null);
    setUploadedFileName(null);
    timerRef.current = window.setInterval(() => {
      setRecordingSeconds((s) => s + 1);
    }, 1000);
  };

  const stopRecording = () => {
    setIsRecording(false);
    if (timerRef.current) clearInterval(timerRef.current);
    const mockBlob = new Blob([new Uint8Array([0, 1, 2, 3, 4, 5])], { type: "audio/webm" });
    setAudioBlob(mockBlob);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setUploadedFileName(file.name);
      setAudioBlob(file);
    }
  };

  const formatTimer = (totalSeconds: number) => {
    const m = Math.floor(totalSeconds / 60);
    const s = totalSeconds % 60;
    return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  };

  const processWithVoiceStudio = async () => {
    setStep("processing");
    try {
      const transcriptionResult = await transcribeAudioFile(
        audioBlob || new Blob(),
        selectedLanguage
      );

      const structuredDraft = await parseConsultationTextWithLLM(
        transcriptionResult.text,
        transcriptionResult.language,
        currentPatient
      );

      setDraft(structuredDraft);
      setDetectedLang(transcriptionResult.language);
      setDetectedLangLabel(transcriptionResult.detectedLanguageLabel);

      setEditDiagnosis(structuredDraft.chiefDiagnosis);
      const initialRemedies: HomeopathicRemedySuggestion[] =
        structuredDraft.caseRecord?.treatment_plan?.medicines_suggested &&
          structuredDraft.caseRecord.treatment_plan.medicines_suggested.length > 0
          ? structuredDraft.caseRecord.treatment_plan.medicines_suggested
          : [
            {
              remedy_name: structuredDraft.suggestedRemedyName || "Nux Vomica",
              potency: structuredDraft.suggestedPotency || "200C",
              dosage_form: "Globules (Size 30 cane sugar)",
              frequency: "4 globules twice daily",
              instructions: structuredDraft.dosageInstruction || "Take 4 globules directly on tongue",
            },
          ];

      setEditRemedies(initialRemedies);
      setEditAdvice(structuredDraft.lifestyleAdvice);
      setEditDoctorNotes(structuredDraft.clinicalNotesDoctorOnly);

      setStep("review");
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : "VoiceStudio processing failed. Please try again.");
      setStep("record");
    }
  };

  const syncedCaseRecord = useMemo(() => {
    if (!draft?.caseRecord) return null;
    const base = draft.caseRecord;
    return {
      ...base,
      clinical_summary: {
        ...base.clinical_summary,
        diagnosis_provisional: editDiagnosis,
        physician_clinical_notes: editDoctorNotes,
      },
      treatment_plan: {
        ...base.treatment_plan,
        diet_and_lifestyle_regimen: editAdvice,
        medicines_suggested: editRemedies,
      },
      patient_visibility_permissions: {
        share_remedies: shareRemedy,
        share_modalities: shareModalities,
        share_lifestyle: shareAdvice,
        share_mental_state: shareMentalState,
        share_miasm: shareMiasm,
        share_conversation_summary: shareClinicalNotes,
      },
    };
  }, [
    draft,
    editDiagnosis,
    editDoctorNotes,
    editAdvice,
    editRemedies,
    shareRemedy,
    shareModalities,
    shareAdvice,
    shareMentalState,
    shareMiasm,
    shareClinicalNotes,
  ]);

  const patientFilteredRecord = useMemo(() => {
    if (!syncedCaseRecord) return null;
    return getPatientVisibleCaseRecord(syncedCaseRecord);
  }, [syncedCaseRecord]);

  const handleCopyJson = () => {
    if (!syncedCaseRecord) return;
    const toCopy = jsonViewMode === "admin-full" ? syncedCaseRecord : patientFilteredRecord;
    navigator.clipboard.writeText(JSON.stringify(toCopy, null, 2));
    setCopiedJson(true);
    setTimeout(() => setCopiedJson(false), 2000);
  };

  const handleDoctorApprove = () => {
    if (!USE_MOCK_DATA) {
      toast.error("Recording clinical visits is unavailable until patient and hospital access is configured.");
      return;
    }
    if (!draft) return;

    const finalApprovedDraft: StructuredConsultationDraft = {
      ...draft,
      chiefDiagnosis: editDiagnosis,
      suggestedRemedyName: editRemedies[0]?.remedy_name || draft.suggestedRemedyName,
      suggestedPotency: editRemedies[0]?.potency || draft.suggestedPotency,
      dosageInstruction: editRemedies[0]?.instructions || draft.dosageInstruction,
      lifestyleAdvice: editAdvice,
      clinicalNotesDoctorOnly: editDoctorNotes,
      caseRecord: syncedCaseRecord || draft.caseRecord,
    };

    const finalRecord = buildApprovedVisitRecord(finalApprovedDraft, {
      shareRemedyWithPatient: shareRemedy,
      shareModalitiesWithPatient: shareModalities,
      shareAdviceWithPatient: shareAdvice,
      shareMentalStateWithPatient: shareMentalState,
      shareMiasmWithPatient: shareMiasm,
      shareClinicalNotesWithPatient: shareClinicalNotes,
      customDoctorNote: editDoctorNotes,
    });

    addVisitSummary(currentPatient.id, finalRecord);

    if (sendWhatsApp) {
      const waUrl = WHATSAPP.buildUrl(
        WHATSAPP.TEMPLATES.CONSULTATION_SUMMARY(currentPatient.name, editDiagnosis, editAdvice),
        currentPatient.phone || WHATSAPP.NUMBER_CLEAN
      );
      window.open(waUrl, "_blank");
    }

    setStep("approved");
    setTimeout(() => {
      onClose();
      setStep("record");
      setDraft(null);
      setAudioBlob(null);
    }, 2200);
  };

  const handleRunEvaluationHarness = async () => {
    setShowHarnessDrawer(true);
    setIsHarnessRunning(true);
    try {
      const rep = await runVoiceStudioEvaluationHarness();
      setHarnessReport(rep);
    } catch {
      toast.error("Evaluation harness test error.");
    } finally {
      setIsHarnessRunning(false);
    }
  };

  if (!isOpen) return null;

  return (
    <>
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="VoiceStudio AI Clinical Scribe"
      subtitle="Synthetic demonstration only; real-data processing is unavailable"
      size="xl"
      headerActions={
        <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="flex items-center gap-1.5 bg-white px-2.5 py-1.5 rounded-xl border border-stone-200">
              <span className="text-stone-500 text-[10px] font-bold">Patient:</span>
              <select
                value={selectedPatientId}
                onChange={(e) => setSelectedPatientId(e.target.value)}
                aria-label="VoiceStudio patient"
                className="bg-transparent text-stone-800 font-bold text-xs outline-none cursor-pointer max-w-[140px] truncate"
              >
                {registeredPatients.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.id})
                  </option>
                ))}
              </select>
            </div>

            <span className="text-[10px] text-stone-500 font-bold">LLM Engine:</span>
            <span className="text-[10px] bg-purple-50 text-purple-900 border border-purple-200 px-2 py-0.5 rounded-lg font-mono font-bold flex flex-wrap items-center gap-1 break-all">
              <span>🧠</span> {modelProviderManager.getProvider().name} ({activeModelId})
            </span>
            <button
              onClick={handleRunEvaluationHarness}
              className="text-[10px] text-purple-900 font-bold px-2 py-1 rounded-lg bg-purple-50 border border-purple-200 hover:bg-purple-100 transition-colors cursor-pointer flex items-center gap-1"
            >
              <span>🔬</span> Evals Harness
            </button>
            <button
              onClick={() => setShowProviderModal(true)}
              className="text-[10px] text-stone-700 font-bold px-2 py-1 rounded-lg bg-white border border-stone-200 hover:bg-stone-100 transition-colors cursor-pointer flex items-center gap-1"
            >
              <span>⚙️</span> Model Settings
            </button>
        </div>
      }
      footer={showHarnessDrawer ? (
        <div className="w-full">
          <VoiceStudioEvaluationDrawer
            isOpen
            onClose={() => setShowHarnessDrawer(false)}
            isHarnessRunning={isHarnessRunning}
            harnessReport={harnessReport}
          />
        </div>
      ) : undefined}
    >

        {/* Content Body */}
        <div className="space-y-6 text-stone-800">
          <div role="note" className="p-3 bg-amber-50 border border-amber-300 rounded-xl text-xs font-semibold text-amber-900">
            Synthetic demo only. Do not record, upload, or enter real patient or clinical information.
            This demo does not record, transcribe, or send audio. The separate evaluation harness may contact the configured VoiceStudio service.
          </div>
          {step === "record" && (
            <VoiceStudioRecordStep
              isExplicitMode={isExplicitMode}
              selectedLanguage={selectedLanguage}
              setSelectedLanguage={setSelectedLanguage}
              isRecording={isRecording}
              recordingSeconds={recordingSeconds}
              audioBlob={audioBlob}
              formatTimer={formatTimer}
              startRecording={startRecording}
              stopRecording={stopRecording}
              fileInputRef={fileInputRef}
              handleFileUpload={handleFileUpload}
              uploadedFileName={uploadedFileName}
              processWithVoiceStudio={processWithVoiceStudio}
            />
          )}

          {step === "processing" && (
            <VoiceStudioProcessingStep
              selectedLanguage={selectedLanguage}
            />
          )}

          {step === "review" && draft && (
            <VoiceStudioReviewStep
              draft={draft}
              detectedLang={detectedLang}
              detectedLangLabel={detectedLangLabel}
              reviewTab={reviewTab}
              setReviewTab={setReviewTab}
              jsonViewMode={jsonViewMode}
              setJsonViewMode={setJsonViewMode}
              handleCopyJson={handleCopyJson}
              copiedJson={copiedJson}
              editDiagnosis={editDiagnosis}
              setEditDiagnosis={setEditDiagnosis}
              editRemedies={editRemedies}
              setEditRemedies={setEditRemedies}
              editAdvice={editAdvice}
              setEditAdvice={setEditAdvice}
              editDoctorNotes={editDoctorNotes}
              setEditDoctorNotes={setEditDoctorNotes}
              syncedCaseRecord={syncedCaseRecord}
              patientFilteredRecord={patientFilteredRecord}
              currentPatient={currentPatient}
              shareRemedy={shareRemedy}
              setShareRemedy={setShareRemedy}
              shareModalities={shareModalities}
              setShareModalities={setShareModalities}
              shareAdvice={shareAdvice}
              setShareAdvice={setShareAdvice}
              shareMentalState={shareMentalState}
              setShareMentalState={setShareMentalState}
              shareMiasm={shareMiasm}
              setShareMiasm={setShareMiasm}
              shareClinicalNotes={shareClinicalNotes}
              setShareClinicalNotes={setShareClinicalNotes}
              sendWhatsApp={sendWhatsApp}
              setSendWhatsApp={setSendWhatsApp}
              sendEmail={sendEmail}
              setSendEmail={setSendEmail}
              onReRecord={() => setStep("record")}
              onClose={onClose}
              onApprove={handleDoctorApprove}
            />
          )}

          {step === "approved" && (
            <div className="py-16 text-center space-y-3">
              <div className="w-16 h-16 rounded-full bg-emerald-100 text-emerald-700 text-3xl flex items-center justify-center mx-auto">
                ✓
              </div>
              <h3 className="font-extrabold text-base text-stone-800">
                Consultation Approved &amp; Released!
              </h3>
              <p className="text-xs text-stone-500 max-w-sm mx-auto">
                Prescription has been added to {currentPatient.name}'s medical timeline and dispatched according to your privacy selections.
              </p>
            </div>
          )}
        </div>

    </Modal>
        <VoiceStudioProviderModal
          isOpen={showProviderModal}
          onClose={() => setShowProviderModal(false)}
        />
    </>
  );
};

export default AdminVoiceStudioModal;
