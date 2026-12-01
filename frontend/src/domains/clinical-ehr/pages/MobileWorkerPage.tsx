import React, { useState, useEffect, useRef, useCallback } from "react";
import { useNavigation } from "@app/store";
import { useTenant } from "@core/tenancy";
import { USE_MOCK_DATA, HOSPITAL } from "../../../core/config";
import { apiFetch } from "../../../core/api/client/httpClient";
import { formatDateISO, splitFullName, combineFullName } from "../../../shared/utils/format";
import {
  processSecureImageUpload,
  computeImageCryptoHash,
  getCooldownStatus,
} from "../api/imageUploadPipeline";
import { useBlobPreview } from "../../../shared/hooks/useBlobPreview";
import CaseRecordCard from "../components/CaseRecordCard";
import ProviderSelector from "../components/ProviderSelector";
import { CooldownStatus } from "../components/CooldownStatus";
import { validateClinicalFile } from "../../../shared/utils/fileValidation";
import { auditService } from "../../../core/observability";

export const MobileWorkerPage: React.FC = () => {
  const { tenant } = useTenant();
  return <MobileWorkerPageContent key={tenant.id} />;
};

const MobileWorkerPageContent: React.FC = () => {
  const { navigateTo } = useNavigation();
  const { tenant } = useTenant();

  const [activeTab, setActiveTab] = useState<"camera" | "ai-scribe" | "records">("camera");

  // ─── Camera / Anti-Spam Upload State ──────────────────────────────────────
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const { previewUrl, setPreviewFile } = useBlobPreview();
  const [computedHash, setComputedHash] = useState<string | null>(null);
  const [isHashing, setIsHashing] = useState<boolean>(false);
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [uploadToast, setUploadToast] = useState<{ type: "success" | "error"; msg: string } | null>(null);

  // 30-Second Debounce Cooldown Timer
  const [isCoolingDown, setIsCoolingDown] = useState(() => getCooldownStatus().inCooldown);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const hashRequestIdRef = useRef(0);
  const hashAbortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => () => {
    hashRequestIdRef.current += 1;
    hashAbortControllerRef.current?.abort();
  }, []);

  // Handle Image Selection / Camera Snapshot
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setUploadToast(null);
    const file = e.target.files?.[0];
    if (!file) return;

    hashAbortControllerRef.current?.abort();
    const requestId = ++hashRequestIdRef.current;
    setComputedHash(null);

    // Validate MIME type and file size
    const validation = validateClinicalFile(file);
    if (!validation.valid) {
      setSelectedFile(null);
      setPreviewFile(null);
      setIsHashing(false);
      hashAbortControllerRef.current = null;
      setUploadToast({
        type: "error",
        msg: validation.error || "File rejected: invalid format or size exceeds 25MB.",
      });
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    setSelectedFile(file);
    setPreviewFile(file);

    const abortController = new AbortController();
    hashAbortControllerRef.current = abortController;
    setIsHashing(true);
    try {
      const hash = await computeImageCryptoHash(file, abortController.signal);
      if (requestId === hashRequestIdRef.current) setComputedHash(hash);
    } catch (err) {
      if (requestId === hashRequestIdRef.current && !(err instanceof DOMException && err.name === "AbortError")) {
        setUploadToast({
          type: "error",
          msg: err instanceof Error ? err.message : "Unable to compute the file hash.",
        });
      }
    } finally {
      if (requestId === hashRequestIdRef.current) {
        setIsHashing(false);
        hashAbortControllerRef.current = null;
      }
    }
  };

  // Verify the selected file hash through the anti-spam pipeline.
  const handleUploadSubmit = async () => {
    if (!selectedFile || !computedHash) return;
    setIsUploading(true);
    setUploadToast(null);

    try {
      const result = await processSecureImageUpload(
        selectedFile,
        selectedFile.name,
        computedHash
      );

      // Audit trail logging
      auditService.logAction("VERIFIED_PRESCRIPTION_HASH", {
        details: {
          fileName: selectedFile.name,
          fileHash: result.fileHash,
          worker: "android_mobile_worker",
        },
      });

      setUploadToast({
        type: "success",
        msg: `Prescription hash checked (${result.fileHash.slice(0, 12)}...). File contents were not uploaded.`,
      });

      setSelectedFile(null);
      setPreviewFile(null);
      setComputedHash(null);
      hashAbortControllerRef.current?.abort();
      hashAbortControllerRef.current = null;
      if (fileInputRef.current) fileInputRef.current.value = "";
    } catch (err: unknown) {
      setUploadToast({
        type: "error",
        msg: err instanceof Error ? err.message : "Upload rejected.",
      });
    } finally {
      setIsUploading(false);
    }
  };

  // ─── Multi-LLM Parsing State ──────────────────────────────────────────────
  const [selectedProvider, setSelectedProvider] = useState<string>("gemini");
  const [selectedModel, setSelectedModel] = useState<string>("gemini-2.5-flash");
  const [symptomText, setSymptomText] = useState<string>(
    "Patient reports chronic gastric heaviness, sour acid reflux after eating. Thermal state is chilly (wants warm blankets). Thirstless. Craves spicy food. Prescribing Nux Vomica 30C, 4 globules twice daily."
  );
  const initialNames = splitFullName("Sita Ramamurthy");
  const [workerFirstName, setWorkerFirstName] = useState<string>(initialNames.firstName);
  const [workerMiddleName, setWorkerMiddleName] = useState<string>(initialNames.middleName);
  const [workerLastName, setWorkerLastName] = useState<string>(initialNames.lastName);
  const [patientNameInput, setPatientNameInput] = useState<string>("Sita Ramamurthy");
  const [isParsing, setIsParsing] = useState<boolean>(false);
  const [parsedAnalysis, setParsedAnalysis] = useState<any | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);

  const handleParseWithLLM = async () => {
    if (!symptomText.trim()) return;
    setIsParsing(true);
    setAiError(null);
    setSaveSuccessMsg(null);

    try {
      const data = await apiFetch<{ homeopathic_analysis: unknown }>("/ai/parse-homeopathy", {
        method: "POST",
        headers: { "X-Tenant-ID": tenant.id, "X-Hospital-ID": tenant.id },
        body: JSON.stringify({
          text: symptomText,
          patient_name: patientNameInput,
          provider: selectedProvider,
          model: selectedModel,
          language: "en",
        }),
      });

      setParsedAnalysis(data.homeopathic_analysis);
    } catch (err: unknown) {
      setAiError(err instanceof Error ? err.message : `Failed to parse symptoms with ${selectedProvider}.`);
    } finally {
      setIsParsing(false);
    }
  };

  const handleSaveToLocalEhr = async () => {
    if (!parsedAnalysis) return;
    setIsParsing(true);
    setAiError(null);
    setSaveSuccessMsg(null);
    try {
      const data = await apiFetch<{ record_id: string; status: string }>("/patient-records", {
        method: "POST",
        headers: { "X-Tenant-ID": tenant.id, "X-Hospital-ID": tenant.id },
        body: JSON.stringify({
          patient_name: patientNameInput,
          homeopathic_analysis: parsedAnalysis,
          visiting_date: formatDateISO(),
        }),
      });
      setSaveSuccessMsg(data.status === "simulated"
        ? `Demo record created (ID: ${data.record_id.slice(0, 8)}...). Not for clinical use.`
        : `Record saved (ID: ${data.record_id.slice(0, 8)}...).`);
    } catch (err: unknown) {
      setAiError(err instanceof Error ? err.message : "Failed to persist record.");
    } finally {
      setIsParsing(false);
    }
  };

  // ─── Mobile Patient Records View (RLS Restricted) State ────────────────────
  const [recordsState, setRecordsState] = useState<{
    tenantId: string; records: any[]; loading: boolean; loaded: boolean; error: string | null;
  }>({ tenantId: tenant.id, records: [], loading: false, loaded: false, error: null });
  const recordsControllerRef = useRef<AbortController | null>(null);

  const fetchMobileRecords = useCallback(async () => {
    recordsControllerRef.current?.abort();
    const controller = new AbortController();
    recordsControllerRef.current = controller;
    setRecordsState((previous) => ({
      tenantId: tenant.id,
      records: previous.tenantId === tenant.id ? previous.records : [],
      loading: true,
      loaded: false,
      error: null,
    }));
    try {
      const data = await apiFetch<{ records: any[] }>("/patient-records?view=mobile", {
        headers: { "X-Tenant-ID": tenant.id, "X-Hospital-ID": tenant.id },
        signal: controller.signal,
      });
      if (!Array.isArray(data.records)) throw new Error("Invalid patient records response.");
      if (!controller.signal.aborted) {
        setRecordsState({ tenantId: tenant.id, records: data.records, loading: false, loaded: true, error: null });
      }
    } catch (error: unknown) {
      if (!controller.signal.aborted) {
        setRecordsState({
          tenantId: tenant.id, records: [], loading: false, loaded: true,
          error: error instanceof Error ? error.message : "Unable to load records.",
        });
      }
    }
  }, [tenant.id]);

  useEffect(() => {
    if (activeTab === "records") void fetchMobileRecords();
    return () => { recordsControllerRef.current?.abort(); };
  }, [activeTab, fetchMobileRecords, tenant.id]);

  const isLoadingRecords = activeTab === "records" &&
    (recordsState.tenantId !== tenant.id || recordsState.loading || !recordsState.loaded);
  const mobileRecords = recordsState.tenantId === tenant.id ? recordsState.records : [];
  const recordsError = recordsState.tenantId === tenant.id ? recordsState.error : null;

  return (
    <div className="max-w-md mx-auto min-h-[85vh] bg-stone-50 pb-16 font-sans">
      {/* ─── Android / Mobile App Top Bar ──────────────────────────────────── */}
      <div className="sticky top-0 z-30 bg-emerald-900 text-white px-4 py-3.5 shadow-md flex items-center justify-between rounded-b-2xl">
        <div className="flex items-center gap-2.5">
          <span className="text-xl">📱</span>
          <div>
            <h1 className="text-sm font-extrabold tracking-wide uppercase">{tenant.shortName || tenant.name} Mobile Clinic</h1>
            <p className="text-[11px] text-emerald-200 flex items-center gap-1 font-medium">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              Local Wi-Fi · {HOSPITAL.BRANCHES.TELE}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {USE_MOCK_DATA ? (
            <span className="bg-amber-500/20 text-amber-200 border border-amber-400/30 text-[10px] font-bold px-2 py-0.5 rounded-full">
              🧪 MOCK
            </span>
          ) : (
            <span className="bg-emerald-500/20 text-emerald-200 border border-emerald-400/30 text-[10px] font-bold px-2 py-0.5 rounded-full">
              🟢 LIVE EHR
            </span>
          )}

          <button
            onClick={() => navigateTo("admin-dashboard")}
            className="text-[11px] bg-white/10 hover:bg-white/20 text-white font-semibold px-2.5 py-1 rounded-lg transition-all"
            title="Switch to Desktop Admin View"
          >
            🖥️ Desktop
          </button>
        </div>
      </div>

      {/* ─── Mobile View Tabs ──────────────────────────────────────────────── */}
      <div className="flex bg-white mx-3 mt-3 p-1 rounded-xl border border-stone-200 shadow-sm text-xs font-bold text-stone-600">
        <button
          onClick={() => setActiveTab("camera")}
          className={`flex-1 py-2 rounded-lg flex items-center justify-center gap-1.5 transition-all ${
            activeTab === "camera" ? "bg-emerald-800 text-white shadow-sm" : "hover:text-stone-900"
          }`}
        >
          <span>📸</span> Camera / Upload
        </button>
        <button
          onClick={() => setActiveTab("ai-scribe")}
          className={`flex-1 py-2 rounded-lg flex items-center justify-center gap-1.5 transition-all ${
            activeTab === "ai-scribe" ? "bg-emerald-800 text-white shadow-sm" : "hover:text-stone-900"
          }`}
        >
          <span>✨</span> Gemini Scribe
        </button>
        <button
          onClick={() => setActiveTab("records")}
          className={`flex-1 py-2 rounded-lg flex items-center justify-center gap-1.5 transition-all ${
            activeTab === "records" ? "bg-emerald-800 text-white shadow-sm" : "hover:text-stone-900"
          }`}
        >
          <span>📋</span> Records
        </button>
      </div>

      {/* ─── TAB 1: Camera Snapshot & Anti-Spam Deduplication ──────────────── */}
      {activeTab === "camera" && (
        <div className="p-3 space-y-4">
          {/* Status / Cooldown Banner */}
          <CooldownStatus onCooldownChange={setIsCoolingDown} />

          {/* Toast Notification */}
          {uploadToast && (
            <div
              className={`p-3 rounded-2xl text-xs font-bold border flex items-center gap-2 ${
                uploadToast.type === "success"
                  ? "bg-emerald-100 border-emerald-300 text-emerald-900"
                  : "bg-red-100 border-red-300 text-red-900"
              }`}
            >
              <span>{uploadToast.type === "success" ? "✓" : "⚠️"}</span>
              <span>{uploadToast.msg}</span>
            </div>
          )}

          {/* Camera Snapshot Area */}
          <div className="bg-white rounded-3xl p-5 border border-stone-200 shadow-sm text-center space-y-4">
            <h2 className="text-sm font-extrabold text-stone-800 flex items-center justify-center gap-1.5">
              <span>📷</span> Prescription Snapshot Capture
            </h2>
            <p className="text-xs text-stone-500">
              Snap a photo or select a prescription file. Only its SHA-256 hash is checked; the file itself is not uploaded.
            </p>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleFileChange}
              disabled={isCoolingDown || isUploading}
              className="hidden"
              id="mobile-camera-input"
            />

            {!previewUrl ? (
              <label
                htmlFor="mobile-camera-input"
                className={`flex flex-col items-center justify-center p-8 rounded-2xl border-2 border-dashed transition-all cursor-pointer ${
                  isCoolingDown
                    ? "border-stone-200 bg-stone-100 cursor-not-allowed opacity-60"
                    : "border-emerald-300 bg-emerald-50/50 hover:bg-emerald-50 hover:border-emerald-500 active:scale-98"
                }`}
              >
                <span className="text-4xl mb-2">📸</span>
                <span className="text-xs font-bold text-emerald-900">
                  {isCoolingDown ? "Cooldown active" : "Tap to Snap Photo or Choose File"}
                </span>
                <span className="text-[10px] text-stone-400 mt-1">JPEG, PNG, WebP supported</span>
              </label>
            ) : (
              <div className="space-y-3">
                <div className="relative rounded-2xl overflow-hidden border border-stone-200 max-h-64 flex items-center justify-center bg-black">
                  <img src={previewUrl} alt="Snapshot Preview" className="max-h-64 w-auto object-contain" />
                </div>

                {isHashing ? (
                  <p className="text-xs text-stone-500 font-semibold animate-pulse">
                    Computing SHA-256 file hash…
                  </p>
                ) : computedHash ? (
                  <div className="bg-stone-50 p-2 rounded-xl border border-stone-200 text-left">
                    <p className="text-[10px] text-stone-400 font-mono uppercase tracking-wider">SHA-256 Hash Signature</p>
                    <p className="text-xs text-stone-800 font-mono break-all">{computedHash}</p>
                  </div>
                ) : null}

                <div className="flex gap-2">
                  <button
                    onClick={() => {
                      hashRequestIdRef.current += 1;
                      hashAbortControllerRef.current?.abort();
                      hashAbortControllerRef.current = null;
                      setSelectedFile(null);
                      setPreviewFile(null);
                      setComputedHash(null);
                      setIsHashing(false);
                      if (fileInputRef.current) fileInputRef.current.value = "";
                    }}
                    className="flex-1 py-2.5 rounded-xl border border-stone-200 text-stone-600 font-bold text-xs hover:bg-stone-50"
                  >
                    Retake
                  </button>

                  <button
                    onClick={handleUploadSubmit}
                    disabled={isUploading || isCoolingDown || isHashing || !computedHash}
                    className="flex-1 py-2.5 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white font-extrabold text-xs shadow-md disabled:opacity-50 flex items-center justify-center gap-1.5"
                  >
                    {isUploading ? "Checking hash…" : "Check Duplicate"}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ─── TAB 2: Free Gemini 2.5 Flash Parsing Loop ──────────────────────── */}
      {activeTab === "ai-scribe" && (
        <div className="p-3 space-y-4">
          <div className="bg-white rounded-3xl p-4 border border-stone-200 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-black uppercase tracking-wider text-stone-700 flex items-center gap-1.5">
                <span>✨</span> Gemini 2.5 Flash AI Scribe
              </h2>
              <span className="text-[10px] bg-emerald-100 text-emerald-800 font-extrabold px-2 py-0.5 rounded-full">
                JSON Mode
              </span>
            </div>

            {/* Reusable Provider Selector */}
            <ProviderSelector
              selectedProvider={selectedProvider}
              onSelectProvider={setSelectedProvider}
              selectedModel={selectedModel}
              onSelectModel={setSelectedModel}
            />

            {/* Patient Name: First Name *, Middle Name (Optional), Last Name * */}
            <div>
              <label className="block text-[11px] font-bold text-stone-600 mb-1">Patient Name *</label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <input
                    type="text"
                    required
                    placeholder="First Name *"
                    value={workerFirstName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setWorkerFirstName(val);
                      setPatientNameInput(combineFullName(val, workerMiddleName, workerLastName));
                    }}
                    className="w-full text-xs p-2.5 rounded-xl border border-stone-200 bg-stone-50 text-stone-800 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
                <div>
                  <input
                    type="text"
                    placeholder="Middle Name (Optional)"
                    value={workerMiddleName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setWorkerMiddleName(val);
                      setPatientNameInput(combineFullName(workerFirstName, val, workerLastName));
                    }}
                    className="w-full text-xs p-2.5 rounded-xl border border-stone-200 bg-stone-50 text-stone-800 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
                <div>
                  <input
                    type="text"
                    required
                    placeholder="Last Name *"
                    value={workerLastName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setWorkerLastName(val);
                      setPatientNameInput(combineFullName(workerFirstName, workerMiddleName, val));
                    }}
                    className="w-full text-xs p-2.5 rounded-xl border border-stone-200 bg-stone-50 text-stone-800 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-stone-600 mb-1">Clinical Dictation / Symptoms</label>
              <textarea
                rows={4}
                value={symptomText}
                onChange={(e) => setSymptomText(e.target.value)}
                placeholder="Dictate or type patient symptoms, modalities, cravings, thermal state..."
                className="w-full text-xs p-2.5 rounded-xl border border-stone-200 bg-stone-50 text-stone-800 focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            {aiError && (
              <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-semibold">
                ⚠️ {aiError}
              </div>
            )}

            {saveSuccessMsg && (
              <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">
                ✓ {saveSuccessMsg}
              </div>
            )}

            <button
              onClick={handleParseWithLLM}
              disabled={isParsing || !symptomText.trim()}
              className="w-full py-2.5 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white font-extrabold text-xs shadow-md transition-all active:scale-98 disabled:opacity-50 flex items-center justify-center gap-1.5"
            >
              {isParsing ? `Structuring with ${selectedProvider}…` : `✨ Parse into Homeopathic Case JSON (${selectedProvider})`}
            </button>
          </div>

          {/* Reusable Modular Case Record Card */}
          {parsedAnalysis && (
            <CaseRecordCard
              record={parsedAnalysis}
              showSaveButton={true}
              onSave={handleSaveToLocalEhr}
              isSaving={isParsing}
              title={`Parsed Case Record (${selectedProvider})`}
            />
          )}
        </div>
      )}

      {/* ─── TAB 3: Restricted Mobile Records (mobile_patient_view) ─────────── */}
      {activeTab === "records" && (
        <div className="p-3 space-y-3">
          <div className="bg-white p-3 rounded-2xl border border-stone-200 text-xs flex items-center justify-between">
            <div>
              <p className="font-extrabold text-stone-800">Mobile Encounters View</p>
              <p className="text-[11px] text-stone-400">
                Text-only view; access is controlled by the backend.
              </p>
            </div>
            <button
              onClick={fetchMobileRecords}
              className="px-2.5 py-1 bg-stone-100 hover:bg-stone-200 text-stone-700 rounded-lg font-bold text-xs"
            >
              ↻ Refresh
            </button>
          </div>

          {isLoadingRecords ? (
            <div className="py-8 text-center text-xs text-stone-400 animate-pulse">
              Loading local patient records…
            </div>
          ) : recordsError ? (
            <div role="alert" className="bg-rose-50 rounded-2xl p-4 text-xs text-rose-800 border border-rose-200">
              {recordsError}
            </div>
          ) : mobileRecords.length === 0 ? (
            <div className="bg-white rounded-2xl p-6 text-center text-xs text-stone-400 border border-stone-100">
              No consultation records found in local database.
            </div>
          ) : (
            mobileRecords.map((r, i) => (
              <div key={r.id || i} className="bg-white p-3.5 rounded-2xl border border-stone-200 shadow-sm space-y-2 text-xs">
                <div className="flex justify-between items-start">
                  <div>
                    <h3 className="font-extrabold text-stone-900 text-sm">{r.patient_name}</h3>
                    <p className="text-[11px] text-stone-400">Date: {r.visiting_date || r.created_at?.slice(0, 10)}</p>
                  </div>
                  <span className="bg-emerald-100 text-emerald-800 font-extrabold text-[10px] px-2 py-0.5 rounded-md">
                    Verified
                  </span>
                </div>

                {r.clinical_summary && (
                  <p className="text-stone-600 bg-stone-50 p-2 rounded-xl text-[11px]">
                    {typeof r.clinical_summary === "string"
                      ? r.clinical_summary
                      : r.clinical_summary.conversation_summary || JSON.stringify(r.clinical_summary)}
                  </p>
                )}

                {r.medicines_suggested && Array.isArray(r.medicines_suggested) && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {r.medicines_suggested.map((m: any, idx: number) => (
                      <span key={idx} className="bg-emerald-50 text-emerald-900 border border-emerald-200 text-[10px] font-bold px-2 py-0.5 rounded-md">
                        {m.remedy_name} {m.potency}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};

export default MobileWorkerPage;
