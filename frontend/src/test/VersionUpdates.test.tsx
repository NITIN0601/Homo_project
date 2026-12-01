// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initCacheReloadListeners } from "../core/api/query/cacheReload";
import { startVersionMonitor } from "../core/api/query/versionMonitor";
import { UpdateNotice } from "../app/layout/UpdateNotice";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const response = (buildId: string) => ({
  ok: true,
  json: async () => ({ buildId }),
});

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe("application updates", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  it("checks the deployed version on focus and reconnect without reloading", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(response("build-a"))
      .mockResolvedValueOnce(response("build-b"))
      .mockResolvedValueOnce(response("build-a"));
    vi.stubGlobal("fetch", fetch);
    const onResult = vi.fn();
    const stop = startVersionMonitor("build-a", onResult);
    try {
      await flush();
      expect(onResult).toHaveBeenLastCalledWith(false);
      expect(fetch).toHaveBeenCalledWith("/version.json", expect.objectContaining({ cache: "no-store", credentials: "omit" }));
      window.dispatchEvent(new Event("focus"));
      await flush();
      expect(fetch).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(30_000);
      window.dispatchEvent(new Event("focus"));
      await flush();
      expect(onResult).toHaveBeenLastCalledWith(true);
      window.dispatchEvent(new Event("online"));
      await flush();
      expect(onResult).toHaveBeenLastCalledWith(false);
    } finally { stop(); }
    await vi.advanceTimersByTimeAsync(600_000);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("reports failed checks and retries on reconnect without claiming an update", async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(response("build-b"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", fetch);
    const onResult = vi.fn();
    const stop = startVersionMonitor("build-a", onResult);
    try {
      await flush();
      expect(warn).toHaveBeenCalledOnce();
      expect(onResult).not.toHaveBeenCalled();
      window.dispatchEvent(new Event("online"));
      await flush();
      expect(onResult).toHaveBeenCalledWith(true);
    } finally { stop(); }
  });

  it("reports malformed metadata and checks again on the scheduled interval", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    const fetch = vi.fn().mockResolvedValueOnce(response("")).mockResolvedValueOnce(response("build-b"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", fetch);
    const onResult = vi.fn();
    const stop = startVersionMonitor("build-a", onResult);
    try {
      await flush();
      expect(warn).toHaveBeenCalledOnce();
      expect(onResult).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(300_000);
      expect(onResult).toHaveBeenCalledWith(true);
    } finally { stop(); }
  });

  it("does not apply an in-flight response after cleanup", async () => {
    let resolve!: (value: ReturnType<typeof response>) => void;
    const fetch = vi.fn().mockReturnValue(new Promise((done) => { resolve = done; }));
    vi.stubGlobal("fetch", fetch);
    const onResult = vi.fn();
    const stop = startVersionMonitor("build-a", onResult);
    const signal = fetch.mock.calls[0][1].signal as AbortSignal;
    stop();
    resolve(response("build-b"));
    await flush();
    expect(signal.aborted).toBe(true);
    expect(onResult).not.toHaveBeenCalled();
  });

  it("surfaces chunk failures without suppressing the error or forcing refresh", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    initCacheReloadListeners();
    try {
      await act(async () => root.render(<UpdateNotice />));
      const event = new Event("vite:preloadError", { cancelable: true });
      await act(async () => window.dispatchEvent(event));
      expect(event.defaultPrevented).toBe(false);
      expect(container.textContent).toContain("A section could not be loaded");
      await act(async () => container.querySelector("button")?.click());
      expect(document.body.textContent).toContain("Unsaved work may be lost");
      const cancel = Array.from(document.querySelectorAll("button")).find((button) => button.textContent === "Not now");
      await act(async () => cancel?.click());
      expect(document.body.textContent).not.toContain("Unsaved work may be lost");
      expect(container.textContent).toContain("A section could not be loaded");
    } finally { act(() => root.unmount()); }
  });
});
