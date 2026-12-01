import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './app/App'
import { initGlobalTelemetryListeners } from './core/observability'
import { initCacheReloadListeners } from './core/api/query/cacheReload'
import { clearLegacyProviderCredentials } from './core/security/legacyProviderCredentials'

clearLegacyProviderCredentials()

// Initialize HIPAA-compliant technical error telemetry
initGlobalTelemetryListeners()

// Surface stale chunk failures without automatically reloading unsaved work
initCacheReloadListeners()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
