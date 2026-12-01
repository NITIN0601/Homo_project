# Frontend Architecture Review

**Reviewed:** 2026-11-27
**Overall status:** Domain-organized SPA; not an end-to-end or production-readiness certification.

For the 2026-11-30 per-dashboard review (Super Admin, Admin, Patient), see [Frontend dashboard review](FRONTEND_DASHBOARD_REVIEW.md).

## Current structure

The React/Vite application uses `frontend/src/app/`, `core/`, `domains/`, `shared/`, `mocks/`, `test/`, and `tests/`. Seven domain areas organize feature code; they do not imply independent deployment or complete feature isolation. `app/api/apiServiceFacade.ts` is an aggregation point, and domain service modules call shared API transport where wired. Some polling, mobile, upload, and provider paths bypass the common transport.

## Validation snapshot

On 2026-11-27:

- Frontend tests: 44 files; 233 passed, 3 skipped.
- `npm --prefix frontend run build`: passed.
- `npm --prefix frontend run check:arch`: failed because `tenant-governance/pages/JoinHospitalPage.tsx` imports an internal IAM component rather than its public domain API.
- Backend tests were not passing in the available environment; see [backend review](BACKEND_ARCHITECTURE_REVIEW.md).

These are local results for a dated snapshot. They do not prove every screen reaches the intended API or that backend authorization/persistence works.

On 2026-11-29, the IAM component was exported through its public domain API. The architecture check, frontend build, and targeted invitation-readiness test passed. The checker still covers only selected dependency patterns.

Later on 2026-11-29, the checkout, consultation-payment, and clinical-media dialogs were gated in real-data mode. Demo checkout and media are labeled as simulations; demo checkout no longer sends the fabricated order to the API. Real-data payment and prescription simulation is also blocked when the backend is disabled. The clinical storage adapter rejects real-data uploads and does not upload demo media. These are safety gates, not completed payment, fulfillment, or media integrations. Messaging and other provider paths still require separate review and gating.

## Integration gaps

### Agastya UI review (2026-11-29)

- The sticky header now uses an opaque white background instead of the shared 72%-opaque glass treatment, so scrolled content cannot reduce navigation contrast. Branding and controls wrap, and desktop primary navigation occupies a centered, wrapping second row.
- The shared header uses a top-right profile menu button for signed-in users and sign-in for guests. Admins can reach billing and customization from the profile menu on mobile; the mobile appointments shortcut opens the admin schedule. Pharmacy navigation remains hidden while medicine ordering is disabled.
- Demo reviews are explicitly fictional; live-review loading has a placeholder and provider failures remain errors. The sample and live carousels share manual, wrapping previous/next navigation.
- These changes do not certify production readiness. Mobile/tablet viewport, keyboard/screen-reader, cross-browser/OS, slow-network, and deployed browser-to-API workflow checks remain required.

### Synthetic client-review release checklist

The selected release target is a synthetic demo, not a real-patient EHR deployment.

| Area | Required release evidence | Current status |
|---|---|---|
| Background requests | No demo API polling, event stream, or server geo detection; local storage sync still works | Demo lifecycle skips these network operations; focused regression test |
| Booking | Explicit simulation, synthetic patient, no provider calls, visible invalid/conflicting-slot errors | Shared booking form/calendar/policies/confirmation; demo behavior in scheduling service, connected transport retained |
| Tenant content | Branding, contact, doctor, timezone and feature visibility match the active clinic | Homepage inquiry phone corrected; remaining content needs clinic verification |
| Navigation | Readable sticky background, wrapping links, active-page announcement | Opaque centered header and patient `aria-current` implemented; viewport matrix pending |
| All dashboard actions | Each button works locally or clearly states unavailable; no accidental real integrations | Not fully audited; admin mutations, messaging, AI and media paths still require checks |
| Accessibility | Keyboard navigation, focus restoration, labels/errors, contrast, reduced motion and touch targets | Manual keyboard/screen-reader audit pending |
| Responsive/browser support | No clipping at mobile/tablet/desktop sizes, zoom and landscape; supported browser versions documented | Synthetic initial-render checks covered 22 routes at 320/390/768/1440 pixels in installed Chrome and Edge, Playwright Firefox and Playwright WebKit; six admin navigation destinations were exercised at 320/768/1440. Visit summary, admin billing and customization overflow on narrow screens. WebKit's local HTTP preview was blank because module requests were upgraded to HTTPS, while a temporary HTTPS preview loaded. Installed Safari, real devices, zoom, landscape, all actions and supported-version certification remain unverified. See the [remediation tracker](../STAFF_ENGINEERING_CODE_REVIEW.md#remediation-progress). |
| Performance | Measured loading/interaction budgets on throttled mobile; no polling storms or growing memory | Warm local synthetic dashboard navigation meets the 200 ms p95 target for the measured paths; cold loads, connected APIs, production conditions and long-session stability remain open. |
| Hosting | Correct Agastya tenant, direct-route refresh, HTTPS, headers, old-asset retention and consistent build artifacts | An update notice and Nginx cache configuration were added; synthetic two-build browser checks passed. The hosting platform is undecided; Nginx/CDN runtime behavior, atomic rollout, asset retention, rollback and API compatibility remain unverified. The current container replaces old assets. |
| Regression checks | Build/typecheck, targeted tests, architecture checks and browser walkthrough | Automated checks pass for tested changes; not a full browser E2E certification |

Sample bookings use only synthetic data and local browser persistence. They do not establish real clinic availability, policy consent, delivery, payment, or durable backend persistence. Other dashboard mutation paths may still call a backend; removing lifecycle polling is not a comprehensive network gate.

Booking policies link to the existing `/terms` and `/privacy-policy` pages in a new tab, keeping the booking form open. These pages use the active site's tenant branding, legal configuration, and contact information. Inline versioned booking documents and their acceptance requirements remain unchanged.

The booking UI is shared between demo and connected modes; there is no separate demo booking page. The scheduling adapter uses the existing scheduling engine and tenant fixture hours, with local capacity/conflict checks. Connected booking still posts every `BookingRequest` field unchanged to `/book-appointment`. The frontend regression suite passed with 247 tests and 3 skipped on 2026-11-29; the demo build and architecture check passed. A DOM integration test covers the real form, calendar, slot picker, sample policies, confirmation, and absence of network requests in demo mode.

- The event-stream and remote audit client targets are not registered backend contracts.
- Tenant configuration has a double-prefixed client path and no matching route.
- Generic clinical storage upload remains unregistered; hash registration now uses the matching authenticated route but does not upload media bytes.
- Raw polling/mobile requests omit shared authentication and tenant context.
- Billing client and backend permission/contract assumptions are inconsistent.

The [API guide](API_TESTING_GUIDE.md) and [wiring map](WIRING_AND_DATA_FLOW.md) provide the current endpoint-level details.

## Detailed source findings

The following source findings were recorded during the 2026-11-25 frontend review. No application source files were changed in the subsequent documentation-only update; provider, browser, and deployment behavior was not re-exercised on 2026-11-27. Treat them as source-level findings that require targeted regression tests, not proof that a live exploit or provider transmission occurred.

Subsequent remediation removed browser-direct model providers and key entry, and attempts to remove legacy browser keys on application startup. Previously exposed keys still require rotation. Demo transcription now returns a local fixed sample without sending audio, while the separate evaluation harness can still make a VoiceStudio health-check GET and displays simulated metrics. Audio retention and deletion are not implemented. A server-owned, tenant-aware integration with consent, audit, retention, and deletion controls remains open. See the [remediation tracker](../STAFF_ENGINEERING_CODE_REVIEW.md#remediation-progress) for current status.

| Priority | Finding | Source/effect | Required closure evidence |
|---|---|---|---|
| P0 | Demo privilege state and logout lifecycle | [`LoginForm.tsx`](../frontend/src/domains/iam-auth/components/LoginForm.tsx) and [`AuthPanel.tsx`](../frontend/src/domains/iam-auth/components/AuthPanel.tsx) contain demo entry paths; active logout in [`AppContext.tsx`](../frontend/src/app/store/AppContext.tsx) did not clear all token abstractions or sensitive domain state. | Production build cannot establish a role from a demo control/profile; logout clears credentials, caches, sensitive state and requests across idle, explicit, 401, and cross-tab paths. |
| P0 | Browser-persisted clinical and appointment state | [`appInitialState.ts`](../frontend/src/app/store/appInitialState.ts) and [`appReducer.ts`](../frontend/src/app/store/appReducer.ts) persist/reload broad domain payloads under origin-wide keys; reset/logout did not clear every copy. | Synthetic user A→logout→user B, tenant switch, reload, second-tab and request-race tests show no prior-user records in storage, state, or network payloads. |
| P0 | Clinical outage fallbacks can look like real processing | [`voiceStudio.ts`](../frontend/src/domains/clinical-ehr/api/voiceStudio.ts) and [`modelProviders.ts`](../frontend/src/domains/clinical-ehr/api/modelProviders.ts) contained simulated transcript/heuristic fallbacks beyond an explicit sandbox boundary; the result can enter the normal review/save flow. | Real-data mode returns an explicit unavailable/error state and creates no synthetic clinical findings; sandbox provenance is visible and cannot write to real clinical endpoints. |
| P0 | Browser model credentials and transcript egress | [`modelProviders.ts`](../frontend/src/domains/clinical-ehr/api/modelProviders.ts) stores/reads provider credentials in browser-accessible state and sends transcript text to provider APIs. The Voice Studio purge action in [`VoiceStudioReviewStep.tsx`](../frontend/src/domains/clinical-ehr/components/voice/VoiceStudioReviewStep.tsx) was UI state, not server-confirmed deletion. | No provider secret in built assets/browser storage; approved server-side egress, retention, consent, deletion, and failure contracts pass tests. |
| P1 | Background polling and mobile operations bypass shared transport | [`AppContext.tsx`](../frontend/src/app/store/AppContext.tsx) has raw polling/stream paths; [`MobileWorkerPage.tsx`](../frontend/src/domains/clinical-ehr/pages/MobileWorkerPage.tsx) uses direct calls and does not provide a complete role/tenant guard. | No protected polling before authenticated identity/capability resolution; use agreed transport; test cancellation on logout/tenant change and server-side authorization. |
| P1 | Mutations may produce false success or duplicate requests | Store-level writes and page/service writes overlap; selected service failures are caught and returned as `null` while UI confirmation/notification can continue. See [`schedulingService.ts`](../frontend/src/domains/scheduling/api/schedulingService.ts), [`AppointmentsPage.tsx`](../frontend/src/domains/scheduling/pages/AppointmentsPage.tsx), and [`AdminDashboard.tsx`](../frontend/src/app/admin/AdminDashboard.tsx). | One mutation owner per use case, visible pending/failure state, server-issued identity, idempotency, and tests for 401/403/409/422/500/offline/double-click. |
| P1 | Payment and checkout simulation is not an authoritative settlement | [`paymentGatewayService.ts`](../frontend/src/domains/billing-finance/api/paymentGatewayService.ts) included simulation/fallback paths; [`CheckoutModal.tsx`](../frontend/src/domains/dispensary-pharmacy/modals/CheckoutModal.tsx) generated local fulfillment details before authoritative order confirmation. | Real mode fails closed without a configured gateway/order service; only server verification/webhooks establish payment/fulfillment state. |
| P1 | Media preview/hash success is not durable upload | [`clinicalStorageService.ts`](../frontend/src/domains/clinical-ehr/api/clinicalStorageService.ts), [`ClinicalMediaUploadModal.tsx`](../frontend/src/domains/clinical-ehr/modals/ClinicalMediaUploadModal.tsx), and [`imageUploadPipeline.ts`](../frontend/src/domains/clinical-ehr/api/imageUploadPipeline.ts) have distinct upload/metadata/hash paths; some error paths can return fabricated references. | Reload retrieves exact authorized bytes; upload failure remains a failure; multipart, size/type validation, object reference, and attachment persistence are covered end to end. |
| P1 | Theme, request tenant, and remote configuration can diverge | [`ThemeProvider.tsx`](../frontend/src/core/tenancy/branding/ThemeProvider.tsx), [`httpClient.ts`](../frontend/src/core/api/client/httpClient.ts), and [`tenantResolver.ts`](../frontend/src/core/tenancy/identity/tenantResolver.ts) resolve context at different boundaries; a remote config loader path is mismatched and not the authority for all views. | One server-confirmed identity/tenant/capability context drives requests, caches and UI; URL/header/local storage cannot grant access; stale responses are discarded. |
| P1 | Telemetry is not a guaranteed PHI-exclusion boundary | [`telemetry.ts`](../frontend/src/core/observability/telemetry.ts) uses pattern redaction and accepts error/route metadata; [`auditClient.ts`](../frontend/src/core/observability/auditClient.ts) is best-effort client audit, not a clinical audit ledger. | Allowlisted payload schema, route templates, bounded fields, redaction tests for synthetic identifiers/narratives, and separate restricted server audit. |
| P1 | Architecture checker covers only selected dependency patterns | [`check-architecture.mjs`](../frontend/scripts/check-architecture.mjs) and boundary tests do not represent a full resolved module graph. The previously recorded deep IAM import was corrected on 2026-11-29. | TypeScript-aware resolved graph, explicit allowed layer directions, cycle/dynamic/re-export checks; invalid fixture tests fail reliably. |
| P1 | Test labels do not imply browser E2E or backend integration coverage | The earlier review found SSR-based render checks and test files with localhost HTTP behavior; helper-only tests do not exercise the full application lifecycle. The 2026-11-27 frontend test run passed, but does not close this integration gap by itself. | Deterministic offline default suite; explicit opt-in synthetic browser/API tests; no unexpected network; test typechecking and role/tenant lifecycle coverage. |
| P1 | Development defaults are not a production release contract | [`env.ts`](../frontend/src/core/config/env.ts), [`httpClient.ts`](../frontend/src/core/api/client/httpClient.ts), [`vite.config.ts`](../frontend/vite.config.ts), and [`index.html`](../frontend/index.html) define defaults/proxy/CSP behavior that require deployment-specific verification. | Immutable production config rejects mock/loopback/unsupported origins, uses approved HTTPS routes and headers, and is verified through the intended proxy/TLS stack. |
| P2 | Global state and full-collection sync limit scale | [`AppContext.tsx`](../frontend/src/app/store/AppContext.tsx) combines unrelated state, persistence, synchronization, and clock responsibilities; repeated collection reads/writes may grow with active tabs and data size. | Use scoped queries, pagination, cancellation, deduplicated requests and measured performance budgets; keep work proportional to the visible page. |
| P2 | Shared controls and domain contracts need deeper accessibility/validation | Shared controls exist in `frontend/src/shared/ui/`, but previous source review identified focus/label/error-association concerns; central and domain type aliases are not complete runtime DTO validation. | Keyboard/screen-reader review, unique IDs, linked error descriptions, schema validation at API boundaries, and explicit locale/timezone/currency tests. |

### Historical performance evidence (2026-11-25)

These are bounded local measurements, not current production capacity claims. They are retained because removing the context would lose useful evidence:

| Measurement | Recorded result | Boundary |
|---|---|---|
| Main JavaScript entry | 190,581 → 166,523 bytes (12.6% smaller); estimated gzip 47,602 → 42,819 bytes | Comparison of two local builds after targeted cleanup |
| Initial HTML-referenced JavaScript | 777,464 bytes; estimated gzip 226,231 bytes across ten scripts/preloads | Excludes CSS and later lazy-loaded routes |
| Entire JavaScript build | 1,824,949 bytes; estimated gzip 527,050 bytes | Total build assets, not initial page transfer |
| Local preview landing | FCP/LCP 84 ms; load 38.5 ms | Unthrottled desktop, first visit, short local sample |
| Admin interactions | Three popup opens: 56, 58, 44 ms; warm navigation FCP 124 ms | Local development measurements, not comparable to the preview test |
| Targeted validation | 34 tests/build/typecheck/architecture check passed; lint had 74 warnings | Earlier 2026-11-25 run; the later 2026-11-27 architecture check failed on the cross-domain import |

No payment, clinical upload, recording, or external model request was exercised in those measurements. They do not establish mobile performance, field INP, long-session memory stability, provider behavior, or production throughput.

### Warm dashboard performance (local synthetic demo)

The target is p95 below 200 ms from a navigation click until destination-specific data is readable, not merely a loading indicator. After warming each path, a Playwright-driven Chrome 158.0.8127.89 run used trusted UI clicks and browser timestamps; it waited for rendered data markers with at least 90% effective opacity and an additional animation frame. There were 30 measured transitions per destination and profile; p95 is the nearest-rank 29th sample. The local host was an Apple M4 Max. Desktop used a 1440×900 viewport without throttling. The 390×844 mobile emulation used 4× CPU slowdown, 150 ms network latency, 1.6 Mbps download and 0.75 Mbps upload. The demo build used synthetic local data; external HTTPS requests were blocked.

| Destination | Desktop p95 (ms) | Mobile p95 (ms) |
|---|---:|---:|
| Admin overview | 31.2 | 42.5 |
| Appointments | 31.8 | 33.1 |
| Patients | 31.3 | 29.8 |
| Inventory | 31.9 | 28.3 |
| Customization | 32.1 | 28.1 |
| Team (roles and member loaded) | 31.7 | 29.4 |
| Calendar | 31.6 | 88.9 |
| Billing | 31.6 | 28.8 |
| Dispatches | 32.0 | 28.1 |
| Patient records | 32.1 | 31.8 |
| Staff read-only inventory | 31.9 | 29.5 |
| Platform console | 31.7 | 40.4 |

The patient records page's 400 ms fade was removed: a three-sample desktop pilot before the change had a 280.6 ms median and 281.1 ms maximum to reach the readability threshold. Repeated navigation in a previous throttled pilot queued requests for the 318,944-byte browser icon and patient records failed to warm within 60 seconds. The browser icon was replaced with a 1,853-byte, 32×32 version of the same logo; the full-size and Apple touch icons are unchanged. The final run reached its markers in all 720 measured transitions, without a recorded page crash or uncaught page error. It also recorded 232 aborted mobile favicon requests; the preview uses `Cache-Control: no-cache`, and deployed cache behavior remains to be verified.

This is a bounded repeated-navigation check, not a guarantee against crashes. It does not measure cold starts, connected APIs or data transfer, authentication services, concurrent users, long-session memory, real devices, other browsers, patient portal sub-tabs or unimplemented staff workspaces. Production load tests, failure/recovery tests, field measurements and deployment-specific cache validation remain necessary.

## Extension guidance

Place feature UI and API logic in the owning domain; depend on another domain only through its public exports. Use shared authenticated transport, explicit error states, and typed request/response contracts. Add frontend tests for user behavior and failures, plus backend/API tests for authorization and tenant ownership. Update the architecture check and wiring documentation whenever paths or ownership change.

No claim of HIPAA, GDPR, DPDP, or other regulatory compliance is made.
