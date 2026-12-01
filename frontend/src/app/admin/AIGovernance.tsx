import React, { useEffect, useState } from "react";
import { apiFetch, USE } from "../../core/api/client/httpClient";

interface AIConfig {
  provider: string;
  modelId: string;
}

interface AIGovernanceState {
  enabled: boolean;
  llmConfig: AIConfig | null;
  configurationEditable: boolean;
  usageAvailable: boolean;
  liveProvidersAvailable: boolean;
}

const providers = ["gemini", "groq", "openai", "anthropic", "ollama"];

export const AIGovernance: React.FC<{ hospitalId: string }> = ({ hospitalId }) => {
  const [state, setState] = useState<AIGovernanceState | null>(null);
  const [config, setConfig] = useState<AIConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const path = `/hospitals/${encodeURIComponent(hospitalId)}/ai-governance`;

  useEffect(() => {
    const controller = new AbortController();
    setState(null);
    setConfig(null);
    setError(null);
    setNotice(null);
    if (!USE) {
      setError("AI Governance requires a backend-connected session.");
      return () => controller.abort();
    }
    apiFetch<AIGovernanceState>(path, { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) {
        setState(result);
        setConfig(result.llmConfig);
      }
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) {
        setError(failure instanceof Error ? failure.message : "Could not load AI governance.");
      }
    });
    return () => controller.abort();
  }, [path]);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!config) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const result = await apiFetch<AIGovernanceState>(path, {
        method: "PUT",
        body: JSON.stringify({ llmConfig: config }),
      });
      setState(result);
      setConfig(result.llmConfig);
      if (!result.enabled) {
        setError("AI Governance was disabled for this partner.");
        return;
      }
      setNotice("AI settings saved. Live providers remain unavailable.");
    } catch (failure: unknown) {
      setError(failure instanceof Error ? failure.message : "Could not save AI settings.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="space-y-4 rounded-2xl border border-indigo-200 bg-white p-5" aria-labelledby="ai-governance-title">
      <h2 id="ai-governance-title" className="text-lg font-bold">AI Governance</h2>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="text-sm text-emerald-700">{notice}</p>}
      {!state && !error && <p>Loading AI governance...</p>}
      {state && !state.enabled && <p>AI features are disabled for this partner. A super administrator must enable AI Governance.</p>}
      {state?.enabled && config && (
        <>
          <p className="text-sm">Synthetic evaluation only. Provider connections, API key storage, and usage reporting are not available.</p>
          {!state.configurationEditable && <p className="text-sm">AI settings can only be changed in synthetic mode.</p>}
          {state.configurationEditable && (
          <form onSubmit={save} className="grid gap-3">
            <label className="grid gap-1 text-sm">Provider
              <select value={config.provider} onChange={(event) => setConfig({ ...config, provider: event.target.value })}>
                {!providers.includes(config.provider) && <option value={config.provider}>{config.provider}</option>}
                {providers.map((provider) => <option key={provider} value={provider}>{provider}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-sm">Model ID
              <input required value={config.modelId} onChange={(event) => setConfig({ ...config, modelId: event.target.value })} />
            </label>
            <button type="submit" disabled={saving} className="w-fit rounded-lg bg-indigo-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
              {saving ? "Saving..." : "Save AI settings"}
            </button>
          </form>
          )}
        </>
      )}
    </section>
  );
};
