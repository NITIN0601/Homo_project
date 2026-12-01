// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const listProviders = vi.hoisted(() => vi.fn());
vi.mock("../core/config", async (importOriginal) => {
  const original = await importOriginal<typeof import("../core/config")>();
  return { ...original, BACKEND: { ...original.BACKEND, ENABLED: true } };
});
vi.mock("../domains/clinical-ehr/api/modelProviders", () => ({
  listServerModelProviders: listProviders,
}));

import { VoiceStudioProviderModal } from "../domains/clinical-ehr/components/voice/VoiceStudioProviderModal";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("server provider catalog", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    listProviders.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("shows all server providers as unavailable without collecting credentials", async () => {
    listProviders.mockResolvedValue([
      { id: "gemini", name: "Google Gemini", available: false },
      { id: "groq", name: "Groq", available: false },
      { id: "openai", name: "OpenAI", available: false },
      { id: "anthropic", name: "Anthropic", available: false },
      { id: "ollama", name: "Ollama", available: false },
    ]);
    await act(async () => root.render(<VoiceStudioProviderModal isOpen onClose={vi.fn()} />));
    const dialog = document.querySelector('[data-shared-modal]')!;
    expect(dialog.querySelectorAll("li")).toHaveLength(5);
    expect(dialog.textContent).toContain("Google Gemini");
    expect(dialog.textContent).toContain("Ollama");
    expect(dialog.querySelector("input")).toBeNull();
    expect(dialog.querySelectorAll("li")[0].textContent).toContain("Unavailable");
  });

  it("shows a clear error if the catalog cannot be loaded", async () => {
    listProviders.mockRejectedValue(new Error("network unavailable"));
    await act(async () => root.render(<VoiceStudioProviderModal isOpen onClose={vi.fn()} />));
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("Could not load");
  });

  it("cancels the request when the settings dialog closes", async () => {
    listProviders.mockReturnValue(new Promise(() => {}));
    await act(async () => root.render(<VoiceStudioProviderModal isOpen onClose={vi.fn()} />));
    const signal: AbortSignal = listProviders.mock.calls[0][0];
    expect(signal.aborted).toBe(false);
    await act(async () => root.render(<VoiceStudioProviderModal isOpen={false} onClose={vi.fn()} />));
    expect(signal.aborted).toBe(true);
  });
});
