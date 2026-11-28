/**
 * ─── Environment Configuration SSOT ─────────────────────────────────────────
 * All import.meta.env.VITE_* variables are accessed ONLY here.
 * No other file may read import.meta.env directly.
 */
export function resolveMockDataMode(
  mode: string,
  isProduction: boolean,
  configuredValue: string | undefined,
): boolean {
  const enabled = configuredValue?.toLowerCase() === "true";
  return isProduction ? mode === "demo" && enabled : configuredValue === undefined || enabled;
}

export const ENV = {
  APP_ENV:          import.meta.env.VITE_APP_ENV ?? (import.meta.env.PROD ? "production" : "development"),
  IS_PRODUCTION:    import.meta.env.PROD || (import.meta.env.VITE_APP_ENV ?? "").toLowerCase() === "production",
  USE_MOCK_DATA:    resolveMockDataMode(
    import.meta.env.MODE,
    import.meta.env.PROD,
    import.meta.env.VITE_USE_MOCK_DATA,
  ),
  BACKEND_URL:      (import.meta.env.VITE_BACKEND_URL ?? import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8000/api/v1").replace(/\/$/, ""),
  TENANT_ID:        import.meta.env.VITE_TENANT_ID ?? "",
  GA_ID:            import.meta.env.VITE_GOOGLE_ANALYTICS_ID ?? "",
  SENTRY_DSN:       import.meta.env.VITE_SENTRY_DSN ?? "",
  VOICESTUDIO_URL:  import.meta.env.VITE_VOICESTUDIO_URL ?? "http://127.0.0.1:3900",
} as const;

