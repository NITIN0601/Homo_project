// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearLegacyProviderCredentials } from "../core/security/legacyProviderCredentials";

const config = vi.hoisted(() => ({ mockMode: true }));
vi.mock("../core/config", async (importOriginal) => {
  const original = await importOriginal<typeof import("../core/config")>();
  return { ...original, get USE_MOCK_DATA() { return config.mockMode; } };
});

afterEach(() => {
  vi.doUnmock("react-dom/client");
  vi.doUnmock("../app/App");
  vi.doUnmock("../core/observability");
  vi.doUnmock("../core/api/query/cacheReload");
  document.body.innerHTML = "";
  localStorage.clear();
  vi.resetModules();
  vi.unstubAllGlobals();
  config.mockMode = true;
});

describe("browser clinical model boundary", () => {
  it("removes old provider credentials without removing unrelated browser data", () => {
    for (const key of ["gemini", "groq", "openai", "anthropic"]) {
      localStorage.setItem(`ehr_llm_key_${key}`, "synthetic-secret");
    }
    localStorage.setItem("unrelated", "keep");
    clearLegacyProviderCredentials();
    for (const key of ["gemini", "groq", "openai", "anthropic"]) {
      expect(localStorage.getItem(`ehr_llm_key_${key}`)).toBeNull();
    }
    expect(localStorage.getItem("unrelated")).toBe("keep");
  });

  it("cleans legacy credentials when the application entry point starts", async () => {
    localStorage.setItem("ehr_llm_key_gemini", "synthetic-secret");
    document.body.innerHTML = '<div id="root"></div>';
    const render = vi.fn();
    vi.doMock("react-dom/client", () => ({ createRoot: () => ({ render }) }));
    vi.doMock("../app/App", () => ({ default: () => null }));
    vi.doMock("../core/observability", () => ({ initGlobalTelemetryListeners: vi.fn() }));
    vi.doMock("../core/api/query/cacheReload", () => ({ initCacheReloadListeners: vi.fn() }));

    await import("../main");
    expect(localStorage.getItem("ehr_llm_key_gemini")).toBeNull();
    expect(render).toHaveBeenCalledOnce();
  });

  it("reports storage removal errors without logging credential values", () => {
    const removeItem = vi.fn(() => { throw new Error("synthetic-secret"); });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("localStorage", { removeItem });
    clearLegacyProviderCredentials();
    expect(removeItem).toHaveBeenCalledTimes(4);
    expect(log).toHaveBeenCalledTimes(4);
    expect(JSON.stringify(log.mock.calls)).not.toContain("synthetic-secret");
    log.mockRestore();
    vi.unstubAllGlobals();
  });

  it("ignores an old external selection and exposes no credential or network provider APIs", async () => {
    localStorage.setItem("ehr_active_llm_provider", "gemini");
    const providers = await import("../domains/clinical-ehr/api/modelProviders");
    expect(providers.modelProviderManager.getActiveProviderId()).toBe("builtin");
    expect("getApiKey" in providers.modelProviderManager).toBe(false);
    expect("setApiKey" in providers.modelProviderManager).toBe(false);
    expect("fetchLiveModelsForProvider" in providers.modelProviderManager).toBe(false);
    expect("testProviderConnection" in providers.modelProviderManager).toBe(false);
    expect("setCustomEndpoint" in providers.modelProviderManager).toBe(false);
    for (const name of ["OpenAILikeProvider", "GeminiProvider", "AnthropicProvider", "OllamaProvider", "PROVIDER_INSTANCES"]) {
      expect(name in providers).toBe(false);
    }
  });

  it("uses only the labeled offline engine in demo mode and rejects real mode", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const { modelProviderManager } = await import("../domains/clinical-ehr/api/modelProviders");
    const result = await modelProviderManager.structureConsultation("Synthetic transcript", "en", {
      id: "synthetic-patient",
      name: "Synthetic Patient",
      initials: "SP",
      email: "synthetic@example.test",
      role: "patient",
    });
    expect(result.providerId).toBe("builtin");
    expect(result.source).toBe("fallback-engine");
    expect(result.structuredCase.patient_details.name).toBe("Synthetic Patient");
    expect(result.structuredCase.metadata.speech_language.original).toBe("English");
    expect(fetch).not.toHaveBeenCalled();

    config.mockMode = false;
    await expect(modelProviderManager.structureConsultation("Synthetic transcript", "en"))
      .rejects.toThrow("unavailable in real-data mode");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("requests only server provider metadata, without sending keys or transcripts", async () => {
    const fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ providers: [{ id: "gemini", name: "Google Gemini", available: false }] }),
    });
    vi.stubGlobal("fetch", fetch);
    const { listServerModelProviders } = await import("../domains/clinical-ehr/api/modelProviders");
    const providers = await listServerModelProviders();
    expect(providers[0].id).toBe("gemini");
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[0][0]).toMatch(/\/ai\/providers$/);
    expect(fetch.mock.calls[0][1].body).toBeUndefined();
  });
});
