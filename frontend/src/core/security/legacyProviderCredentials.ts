import { STORAGE_KEYS } from "../config";

export function clearLegacyProviderCredentials(): void {
  for (const key of [
    STORAGE_KEYS.LLM_KEY_GEMINI,
    STORAGE_KEYS.LLM_KEY_GROQ,
    STORAGE_KEYS.LLM_KEY_OPENAI,
    STORAGE_KEYS.LLM_KEY_ANTHROPIC,
  ]) {
    try {
      localStorage.removeItem(key);
    } catch {
      console.error(`Unable to remove legacy browser provider credential: ${key}`);
    }
  }
}
