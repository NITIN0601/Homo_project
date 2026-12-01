// @vitest-environment jsdom
import React, { act, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activateCooldown } from "../domains/clinical-ehr/api/imageUploadPipeline";
import { CooldownStatus } from "../domains/clinical-ehr/components/CooldownStatus";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe("CooldownStatus", () => {
  let container: HTMLDivElement;
  let root: Root;
  let pageRenderCount: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    activateCooldown();
    pageRenderCount = vi.fn();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  it("updates the countdown without rerendering its parent every second", () => {
    const PageHarness = () => {
      const [, setCoolingDown] = useState(false);
      useEffect(() => pageRenderCount());
      return <CooldownStatus onCooldownChange={setCoolingDown} />;
    };

    act(() => root.render(<PageHarness />));
    const initialPageRenderCount = pageRenderCount.mock.calls.length;
    expect(container.textContent).toContain("30s");

    act(() => vi.advanceTimersByTime(1000));

    expect(container.textContent).toContain("29s");
    expect(pageRenderCount).toHaveBeenCalledTimes(initialPageRenderCount);

    act(() => vi.advanceTimersByTime(29000));

    expect(container.textContent).toContain("Deduplication prevents identical camera snapshots.");
    expect(pageRenderCount).toHaveBeenCalledTimes(initialPageRenderCount + 1);
  });
});
