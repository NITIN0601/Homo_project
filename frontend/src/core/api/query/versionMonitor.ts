const CHECK_INTERVAL_MS = 5 * 60 * 1000;
const MIN_CHECK_INTERVAL_MS = 30 * 1000;
const REQUEST_TIMEOUT_MS = 15 * 1000;

export function startVersionMonitor(buildId: string, onResult: (updateAvailable: boolean) => void): () => void {
  let stopped = false;
  let inFlight: AbortController | null = null;
  let lastCheck = 0;
  let reportedFailure = false;
  let timer: ReturnType<typeof setTimeout>;

  const check = async (force = false): Promise<void> => {
    if (stopped || inFlight || document.visibilityState === "hidden" || !navigator.onLine) return;
    if (!force && Date.now() - lastCheck < MIN_CHECK_INTERVAL_MS) return;
    lastCheck = Date.now();
    const controller = new AbortController();
    inFlight = controller;
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch("/version.json", {
        cache: "no-store",
        credentials: "omit",
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`Version check returned HTTP ${response.status}`);
      const data: unknown = await response.json();
      if (!data || typeof data !== "object" || !("buildId" in data) ||
          typeof data.buildId !== "string" || !data.buildId.trim()) {
        throw new Error("Version response is invalid");
      }
      if (!stopped) {
        reportedFailure = false;
        onResult(data.buildId !== buildId);
      }
    } catch (error) {
      if (!stopped && !reportedFailure) {
        reportedFailure = true;
        console.warn("[VersionMonitor] Unable to check for updates.", error);
      }
    } finally {
      clearTimeout(timeout);
      inFlight = null;
    }
  };

  const schedule = (): void => {
    timer = setTimeout(() => {
      void check();
      schedule();
    }, CHECK_INTERVAL_MS * (0.8 + Math.random() * 0.4));
  };
  const onVisible = (): void => { if (document.visibilityState === "visible") void check(); };
  const onOnline = (): void => { void check(true); };
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("focus", onVisible);
  window.addEventListener("online", onOnline);
  void check(true);
  schedule();

  return () => {
    stopped = true;
    inFlight?.abort();
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener("focus", onVisible);
    window.removeEventListener("online", onOnline);
  };
}
