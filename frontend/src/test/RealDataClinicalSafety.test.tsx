import React from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const config = vi.hoisted(() => ({ mockMode: false }));
vi.mock("../core/config", async (importOriginal) => {
  const original = await importOriginal<typeof import("../core/config")>();
  return { ...original, get USE_MOCK_DATA() { return config.mockMode; } };
});

vi.mock("@app/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("../app/store")>();
  return {
    ...original,
    useAuth: () => ({
      authUser: { id: "new-patient", name: "New Patient", role: "patient" },
      openAuthModal: () => {},
    }),
    useClinical: () => ({
      visitSummaries: {},
      consultationInvoices: [],
      updatePatientMedicalFile: () => {},
    }),
    useCart: () => ({ addToCart: () => {} }),
    useNavigation: () => ({ navigateTo: () => {} }),
  };
});

import { appReducer } from "../app/store/appReducer";
import { INITIAL_STATE } from "../app/store/appInitialState";
import { transcribeAudioFile } from "../domains/clinical-ehr/api/voiceStudio";
import { modelProviderManager } from "../domains/clinical-ehr/api/modelProviders";
import { VisitSummaryPage } from "../domains/clinical-ehr/pages/VisitSummaryPage";
import { ThemeProvider } from "../core/tenancy/branding/ThemeProvider";
import { AppProvider } from "../app/store/AppContext";

beforeEach(() => { config.mockMode = false; });
afterEach(() => vi.unstubAllGlobals());

describe("real-data clinical safety", () => {
  it("does not merge demo patient records into server results", () => {
    const state = appReducer(INITIAL_STATE, { type: "SET_VISIT_SUMMARIES", payload: {} });
    expect(state.visitSummaries).toEqual({});
  });

  it("does not invent a record for a patient with no medical file", () => {
    const html = renderToString(<ThemeProvider><AppProvider><VisitSummaryPage /></AppProvider></ThemeProvider>);
    expect(html).toContain("No medical record is available for your account.");
    expect(html).not.toContain("Acute Dyspepsia");
  });

  it("blocks transcription and browser clinical AI before any network request", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(transcribeAudioFile(new Blob(["synthetic audio"]))).rejects.toThrow("unavailable in real-data mode");
    await expect(modelProviderManager.structureConsultation("synthetic transcript")).rejects.toThrow("unavailable in real-data mode");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps the simulated transcription fallback in mock mode", async () => {
    config.mockMode = true;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
    const result = await transcribeAudioFile(new Blob(["synthetic audio"]), "en");
    expect(result.source).toBe("fallback-engine");
    expect(result.text).not.toBe("");
  });
});
