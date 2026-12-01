import type { HomeopathicCaseRecord, UserProfile } from "@core/types";
import { USE_MOCK_DATA } from "../../../core/config";
import { apiFetch } from "../../../core/api/client/httpClient";
import { extractHomeopathicCaseRecord } from "./voiceStudio";

export type LLMProviderId = "builtin";

export interface ServerModelProvider {
  id: "gemini" | "groq" | "openai" | "anthropic" | "ollama";
  name: string;
  available: false;
}

export async function listServerModelProviders(signal?: AbortSignal): Promise<ServerModelProvider[]> {
  const catalog = await apiFetch<{ providers: ServerModelProvider[] }>("/ai/providers", {
    signal,
    retries: 0,
  });
  return catalog.providers;
}

export interface LLMGenerationResult {
  providerId: LLMProviderId;
  providerName: string;
  modelUsed: string;
  structuredCase: HomeopathicCaseRecord;
  latencyMs: number;
  source: "live-llm" | "fallback-engine";
  status: "success" | "fallback" | "error";
  rawResponseText?: string;
  errorMessage?: string;
}

const BUILTIN_PROVIDER = { name: "Built-in synthetic demo engine" };
const BUILTIN_MODEL = "deterministic-homeo-v1";

export const MODEL_PROVIDERS: Record<LLMProviderId, typeof BUILTIN_PROVIDER> = {
  builtin: BUILTIN_PROVIDER,
};

class ModelProviderManager {
  public getProvider(): typeof BUILTIN_PROVIDER {
    return BUILTIN_PROVIDER;
  }

  public getActiveProviderId(): LLMProviderId {
    return "builtin";
  }

  public getActiveModelId(): string {
    return BUILTIN_MODEL;
  }

  public async structureConsultation(
    transcript: string,
    originalLanguage: string = "Telugu",
    patient?: UserProfile | null
  ): Promise<LLMGenerationResult> {
    if (!USE_MOCK_DATA) {
      throw new Error("Browser-based clinical AI is unavailable in real-data mode.");
    }

    const startTime = performance.now();
    return {
      providerId: "builtin",
      providerName: BUILTIN_PROVIDER.name,
      modelUsed: BUILTIN_MODEL,
      structuredCase: extractHomeopathicCaseRecord(transcript, originalLanguage, patient),
      latencyMs: Math.round(performance.now() - startTime),
      source: "fallback-engine",
      status: "success",
    };
  }
}

export const modelProviderManager = new ModelProviderManager();
