let chunkLoadFailed = false;
let initialized = false;
const listeners = new Set<() => void>();

export function subscribeToChunkLoadFailure(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function hasChunkLoadFailure(): boolean {
  return chunkLoadFailed;
}

function reportChunkLoadFailure(): void {
  if (chunkLoadFailed) return;
  chunkLoadFailed = true;
  for (const listener of listeners) listener();
}

export function initCacheReloadListeners(): void {
  if (typeof window === "undefined" || initialized) return;
  initialized = true;
  window.addEventListener("vite:preloadError", reportChunkLoadFailure);
  window.addEventListener("unhandledrejection", (event) => {
    const message = event.reason?.message || String(event.reason || "");
    if (
      message.includes("Failed to fetch dynamically imported module") ||
      message.includes("error loading dynamically imported module") ||
      message.includes("Importing a module script failed") ||
      message.includes("Loading chunk")
    ) {
      reportChunkLoadFailure();
    }
  });
}
