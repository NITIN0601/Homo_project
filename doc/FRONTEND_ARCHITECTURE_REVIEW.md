# Frontend architecture and readiness review

**Review date:** 2026-11-25  
**Baseline:** `1a6ef08`  
**Scope:** `frontend/`, plus the root npm manifest for workspace/script context. No application changes were made.  
**Companion:** [Backend architecture review](BACKEND_ARCHITECTURE_REVIEW.md).

## Follow-up: reuse, dead code, and performance (2026-11-25)

This follow-up covers the current frontend worktree using TypeScript module resolution, import searches, existing lint/architecture checks, a production build, and bounded browser measurements. The original report below is retained as a historical baseline; its older code findings and unavailable-tool outcomes are not a current regression checklist.

### Verified cleanup

- Removed the unreferenced legacy shell and clinical-module editor. The active shell remains in [app/App.tsx](../frontend/src/app/App.tsx), and partner feature editing remains in [ManageFeaturesModal](../frontend/src/domains/tenant-governance/modals/ManageFeaturesModal.tsx). Updated the file inventories and portal diagram.
- Removed unused eager exports for About, Terms, and Privacy pages from the [patient-engagement barrel](../frontend/src/domains/patient-engagement/index.ts). These pages remain accessible through the router's existing lazy imports; all three now produce separate chunks.
- Consolidated cloud API-key and local Ollama connection fields in [VoiceStudioProviderModal](../frontend/src/domains/clinical-ehr/components/voice/VoiceStudioProviderModal.tsx), preserving password masking, endpoint editing, and provider-specific test callbacks. Non-built-in model lists are constructed once per provider per render rather than twice.
- Did not delete compatibility barrels, planned platform modules, or the query cache solely because they have no production importer. For example, [queryClient](../frontend/src/core/api/query/queryClient.ts) has tenant-isolation test coverage.

### Measured results

| Measurement | Result and boundary |
|---|---|
| Main JavaScript entry | 190,581 to 166,523 bytes: **12.6% smaller**. Gzip estimate: 47,602 to 42,819 bytes. |
| Initial HTML-referenced JavaScript | 777,464 bytes; gzip estimate 226,231 bytes across ten scripts/preloads. Excludes CSS and subsequently loaded routes. |
| Entire JavaScript build | 1,824,949 bytes; gzip estimate 527,050 bytes. Lazy splitting improves initial loading, not total downloaded size across every route. |
| Production-preview neutral landing | Local, unthrottled desktop, first visit to the preview origin: FCP/LCP **84 ms**, load **38.5 ms**, zero observed long tasks during the short sample. |
| Development controller interactions | Three read-only partner-popup opens: **56, 58, 44 ms**. Warm navigation FCP **124 ms**; zero observed long tasks during the approximately 21-second sample. Not comparable to the unauthenticated production landing as an A/B test. |
| Validation | **34 targeted tests passed**, build/type-check passed, architecture check passed. Lint exits successfully but retains **74 warnings**, including 13 unused-variable warnings; this is not a clean-lint claim. |

No payments, clinical uploads, recording, or external model calls were exercised. These local samples do not establish mobile/slow-network performance, memory stability over long sessions, field INP, or production throughput.

### Remaining reuse and performance priorities

1. **Unify authenticated transport and synchronization first.** [AppContext](../frontend/src/app/store/AppContext.tsx) duplicates HTTP writes and four sequential polling reads outside the [shared HTTP client](../frontend/src/core/api/client/httpClient.ts). Its polling schedule is 15-20 seconds, with extra focus/visibility refreshes. Direct read-only checks returned **401** for `/api/visit-summaries` and **404** for `/api/events/stream`; the other three legacy polling endpoints returned 200. Reuse the authenticated, tenant-aware client/domain services and establish a verified event-stream contract before changing endpoints, retries, or synchronization semantics.
2. **Use existing domain contexts instead of the composite state facade.** Auth, navigation, cart, scheduling, and clinical contexts are already provided. The backwards-compatible `useApp()` value depends on the whole state and clock-derived values, so unrelated updates can notify broad consumers. Migrate consumers incrementally and measure commits with React Profiler under representative appointment/inventory loads.
3. **Reduce eager account-form dependencies.** [NavUserControls](../frontend/src/app/layout/NavUserControls.tsx) imports the account panel eagerly, which imports login/registration forms. The initial build includes a roughly 244 KB validation vendor chunk. Evaluate lazy account-form loading or narrower library imports without weakening phone/input validation. Spreadsheet code is already a separate lazy vendor chunk; do not treat it as initial-page download cost.
4. **Preserve and reuse shared form/draft/confirmation utilities.** Shared phone input, draft-persistence, and confirmation-dialog helpers are existing extension points. Consolidate additional feature-local implementations only after comparing validation, tenant/draft scope, and confirmation semantics; similar markup alone is not proof of equivalent behavior.

The synchronization failures and broader transport/state coupling were reported rather than hidden by speculative endpoint changes or automatic retry suppression.

## 1. Executive decision

**Do not release this frontend for real clinical use yet.** The domain folders are a useful organizational foundation, but they do not currently provide independently disconnectable features, a single authenticated API boundary, or a reliable clinical-data lifecycle. Several apparently successful workflows can use fabricated data or continue after persistence/payment failure.

The highest-priority release blockers are:

1. Production-visible demo sign-in can establish privileged **client UI state**, while logout leaves the actual token abstraction and sensitive state alive.
2. Clinical, appointment and billing data use origin-wide browser persistence, and global polling continues without an authenticated/tenant-bound lifecycle.
3. Clinical-service outages can produce simulated transcripts and heuristic treatment drafts outside an explicit sandbox.
4. Browser-side model credentials and transcript egress bypass a server policy boundary; audio retention/purge controls do not represent confirmed server actions.

These are verified source behaviors, not claims that a backend authorization bypass was exercised. Backend enforcement, storage, deployment headers and provider agreements must be evaluated using the companion review. This document does **not** certify HIPAA, GDPR, DPDP or other regulatory compliance; compliance-oriented source comments are not evidence of compliance.

### Priority definitions

| Priority | Meaning |
|---|---|
| P0 | Block any release handling real clinical data until resolved and demonstrated with synthetic tests. |
| P1 | Required before a production pilot or before enabling the affected integration. |
| P2 | Planned engineering improvement with measurable acceptance criteria. |

## 2. Method, coverage and validation

### Evidence boundaries

- Inventoried all **337 source files**, including seven domains, application composition, core platform, shared UI/hooks/forms, internationalization, mocks and **16 test files**. Used bounded source reads and import/call-site searches across these areas; this was not a line-by-line correctness proof of approximately 46,000 source lines.
- Traced boot → providers → state → routes → domain services → transport, plus clinical media/voice/model flows, billing, scheduling and tenant changes.
- Performed a dependency-free local import-path resolution scan: **no missing local static/dynamic literal import paths found**; this is not TypeScript, export, cycle or runtime validation.
- The same scan found **31 domain files importing application-layer modules** and **34 production files calling `useApp()`**, demonstrating substantial remaining coupling.
- No dependencies were installed or restored. Build/lint/test executables were absent, and the preferred no-install approach avoided registry calls and dependency lifecycle scripts.
- No backend was started; no real integrations, browsers, network audit scans or patient datasets were exercised. Runtime symptoms, bundle sizes and throughput remain unmeasured unless explicitly stated below.
- Root git status was clean at initial inspection. The requested report is the only frontend-owned deliverable; this review does not modify application code.

### Exact existing command outcomes

Commands ran from the repository root with Node **v24.18.0**. Each npm invocation also emitted the existing user-config warning about `always-auth`; it was not the failure cause.

| Command | Result | Exact material outcome |
|---|---|---|
| `npm --prefix frontend run build` | Exit **127**, blocked | Script: `tsc -b && vite build`; `sh: tsc: command not found`. Vite did not run; no build or bundle-size result. |
| `npm --prefix frontend run lint` | Exit **127**, blocked | Script: `oxlint`; `sh: oxlint: command not found`. No lint result. |
| `npm --prefix frontend run check:arch` | Exit **0**, passed | `[Architecture Check Passed] All architectural boundaries and dependency directions are respected.` Interpret only within the limited rules in §6. |
| `npm --prefix frontend run test` | Exit **127**, blocked | Script: `vitest run`; `sh: vitest: command not found`. **No tests executed**, including the suite containing live HTTP calls. |

The scripts are defined in the [frontend manifest](../frontend/package.json#L6-L16). A successful architecture check is not a successful build, privacy assessment or integration test.

## 3. Current architecture and strengths

```text
main.tsx
  ├─ global telemetry + stale-chunk reload listeners
  └─ AppProviders
       RootErrorBoundary → ThemeProvider → AppProvider → ToastProvider
         └─ AppShell in app/App.tsx
              navigation + global widgets/modals
              AppRouter switch on AppContext.activePage
                lazy top-level pages; eager admin sub-tabs

AppProvider
  one reducer + browser persistence + raw HTTP writes + polling + SSE
  exposes Auth / Navigation / Cart / Scheduling / Clinical slices
  also exposes a large backwards-compatible useApp facade

Domain UI → app/store or app/api facade → domain services
                                          ├─ apiFetch(configured base)
                                          ├─ serverFetch(origin-relative)
                                          └─ direct fetch/provider calls
```

Evidence: [entrypoint](../frontend/src/main.tsx#L1-L18), [provider composition](../frontend/src/app/AppProviders.tsx#L11-L22), [active shell](../frontend/src/app/App.tsx#L22-L101), [router](../frontend/src/app/router/AppRouter.tsx#L1-L72), [API facade](../frontend/src/app/api/apiServiceFacade.ts#L1-L36).

### Strengths worth preserving

- Seven explicit business domains with API/model/UI organization and public entrypoints provide a practical migration seam, rather than requiring a rewrite.
- Top-level pages use `React.lazy`/`Suspense`; spreadsheet and voice modals also have lazy entrypoints: [router](../frontend/src/app/router/AppRouter.tsx#L6-L17), [admin orchestrator](../frontend/src/app/admin/AdminModalOrchestrator.tsx#L23-L24).
- Existing context slices, shared controls, phone validation and extracted onboarding fields are reusable building blocks: [context composition](../frontend/src/app/store/AppContext.tsx#L895-L909), [shared Input](../frontend/src/shared/ui/Input.tsx#L13-L86), [governance exports](../frontend/src/domains/tenant-governance/index.ts#L7-L16).
- The common HTTP client already supplies credentials, tenant/request headers, abort-signal forwarding and optional idempotency keys: [transport](../frontend/src/core/api/client/httpClient.ts#L26-L60).
- Hidden-tab polling suppression, a jittered poll schedule, object-URL cleanup, upload size/type checks, incident IDs, error boundaries and bounded in-memory audit retention show useful defensive intent: [polling](../frontend/src/app/store/AppContext.tsx#L538-L617), [upload checks](../frontend/src/shared/utils/fileValidation.ts#L7-L42), [media cleanup](../frontend/src/domains/clinical-ehr/modals/ClinicalMediaUploadModal.tsx#L58-L65), [audit buffer](../frontend/src/core/observability/auditClient.ts#L30-L32).
- Timezone/slot logic is extracted into scheduling/core utilities with targeted tests; preserve this investment while making server reservations authoritative: [timezone tests](../frontend/src/test/TimezoneScheduling.test.ts#L15-L60), [booking timestamps](../frontend/src/domains/scheduling/pages/AppointmentsPage.tsx#L330-L341).

## 4. Prioritized findings

### FE-01 — P0 — Demo privilege state and incomplete logout undermine session boundaries

**Verified:** The login form always renders privileged demo buttons; the quick-demo handler does not check mock mode and directly calls `login(profile)`. Normal password login does branch on mock mode. Cached authentication is restored from a JSON profile, while route guards inspect that client role.

- [Always-rendered demo controls](../frontend/src/domains/iam-auth/components/LoginForm.tsx#L57-L96)
- [Unguarded quick-demo handler](../frontend/src/domains/iam-auth/components/AuthPanel.tsx#L63-L106)
- [Cached-profile bootstrap](../frontend/src/app/store/appInitialState.ts#L31-L42)
- [Client-role guard](../frontend/src/domains/iam-auth/components/ProtectedRoute.tsx#L182-L209)

The active `logout()` dispatches a reducer action, not `authService.logout()` or `tokenStorage.clearToken()`. The reducer removes only the local-storage token and profile; the token abstraction retains its in-memory/session-storage copies. Logout also leaves appointments, visits, invoices, orders and modal-related data in state. Thus idle logout and cross-tab logout can hide authenticated UI while subsequent common-client calls still obtain a token.

- [Active logout](../frontend/src/app/store/AppContext.tsx#L179-L186)
- [Logout reducer](../frontend/src/app/store/appReducer.ts#L194-L211)
- [Token read/write behavior](../frontend/src/core/security/tokenStorage.ts#L9-L58)
- [Unused-by-active-logout alternative](../frontend/src/domains/iam-auth/api/authService.ts#L151-L158)

**Impact:** Misleading privilege boundaries and residual clinical exposure on shared devices. The quick-demo action proves privileged frontend rendering, not successful server authorization.

**Required change:** Remove demo entrypoints/mocks from real-data builds; hydrate identity from a server-validated session; use one termination command to clear credentials, sensitive state/cache/drafts, close streams, abort requests and revoke the server session where supported. Prefer HttpOnly cookie sessions with an explicit CSRF contract, not JavaScript-readable bearer persistence.

**Acceptance:** Production-mode tests cannot establish any authenticated role through demo controls, cached profile mutation or URL state. Explicit/idle/401/cross-tab logout makes `getToken()` empty, stops requests, clears sensitive state and remains logged out after reload.

### FE-02 — P0 — Clinical browser persistence is unscoped and survives user/tenant transitions

**Verified:** Appointments and invoices load from global storage keys; clinical summaries use a global record map. Reducer actions persist full clinical and appointment payloads. `LOGIN` writes the full profile again, undoing the service's limited field stripping. `RESET_CLINICAL_STATE` clears four in-memory fields only; persisted copies, orders, inventory and child component state remain outside that reset.

- [Bootstrap reads](../frontend/src/app/store/appInitialState.ts#L104-L142)
- [Appointment writes](../frontend/src/app/store/appReducer.ts#L105-L129)
- [Full profile write](../frontend/src/app/store/appReducer.ts#L171-L190), versus [service sanitization](../frontend/src/domains/iam-auth/api/authService.ts#L9-L20)
- [Clinical writes](../frontend/src/app/store/appReducer.ts#L278-L316)
- [Reset coverage](../frontend/src/app/store/appReducer.ts#L413-L420)
- [Tenant/session event handling](../frontend/src/app/store/AppContext.tsx#L648-L675)

**Impact:** A later user or tenant on the same origin can rehydrate prior state; logout is not data disposal. Client-side patient visibility filtering is presentation logic, not data minimization: full case objects can already exist in browser state/storage before [patient JSON filtering](../frontend/src/domains/clinical-ehr/modals/ViewCaseRecordJsonModal.tsx#L65-L77).

**Required change:** Default real clinical data to short-lived memory, fetched by authenticated scope. Persist only approved non-sensitive preferences. If offline clinical capability is truly required, separately design bounded retention, access controls, device risk management and purge semantics; a storage-key prefix alone is insufficient protection. Use a session/tenant epoch to invalidate all old responses and remount feature-local state.

**Acceptance:** Synthetic user A → logout → user B, tenant A → tenant B, reload, second-tab and request-race tests expose no prior records, identifiers, payment details, media or credentials in state/storage/network payloads. Server patient DTOs omit staff-only fields before transmission.

### FE-03 — P0 — Clinical outage fallbacks can fabricate a consultation

**Verified:** After both transcription transports fail, the service always returns a simulated language-specific transcript; this is not conditioned on `USE_MOCK_DATA`. It includes fabricated confidence/timing values. Provider failures or missing credentials can also return heuristic case/treatment drafts using default clinical content. The UI has a doctor review/approval step, but approving still sends the resulting record to the normal visit flow.

- [Unconditional simulated-transcription fallback](../frontend/src/domains/clinical-ehr/api/voiceStudio.ts#L178-L207)
- [Simulated result metadata](../frontend/src/domains/clinical-ehr/api/voiceStudio.ts#L218-L234)
- [Heuristic defaults](../frontend/src/domains/clinical-ehr/api/voiceStudio.ts#L290-L309)
- [Provider-failure fallback](../frontend/src/domains/clinical-ehr/api/modelProviders.ts#L169-L183)
- [No-key fallback](../frontend/src/domains/clinical-ehr/api/modelProviders.ts#L1036-L1060)
- [Normal approval/save path](../frontend/src/domains/clinical-ehr/components/voice/AdminVoiceStudioModal.tsx#L349-L389)

There are additional unguarded mock-data paths: live `SET_VISIT_SUMMARIES` merges the demo map, the patient page supplies a fabricated medical-file fallback, and admin media starts with mock media regardless of mode: [reducer](../frontend/src/app/store/appReducer.ts#L310-L316), [patient fallback](../frontend/src/domains/clinical-ehr/pages/VisitSummaryPage.tsx#L25-L45), [admin initial media](../frontend/src/app/admin/AdminDashboard.tsx#L93-L104).

**Impact:** Clinical records may look complete without reflecting the actual consultation. Source labels and clinician review mitigate neither fabricated evidence nor accidental approval sufficiently for a real-data release.

**Required change:** Fail closed in real-data mode; distinguish unavailable transcription from empty transcription and AI draft from clinician-authored facts. Keep synthetic transcripts/records in a separate sandbox artifact. Preserve provenance and clinician sign-off without inventing symptoms, demographics, doses or confidence.

**Acceptance:** Disconnected/timeout/provider-error/no-key tests create no synthetic patient findings or treatment records in real-data mode; missing patient data renders an empty/error state. Sandbox mode is visibly labeled and cannot write to real clinical endpoints.

### FE-04 — P0 — Browser model secrets, transcript egress and misleading audio purge

**Verified:** The model manager stores provider credentials in `localStorage` and can read provider-specific frontend environment variables. Provider implementations send transcript text directly from the browser to external services; one provider places the credential in the query string. Transcript wrapping is prompt delimiting, not PHI redaction or an egress policy.

- [Credential storage/environment lookup](../frontend/src/domains/clinical-ehr/api/modelProviders.ts#L953-L975)
- [Direct model request](../frontend/src/domains/clinical-ehr/api/modelProviders.ts#L397-L419)
- [Query-string credential request](../frontend/src/domains/clinical-ehr/api/modelProviders.ts#L482-L508)
- [Additional direct provider](../frontend/src/domains/clinical-ehr/api/modelProviders.ts#L574-L596)

The transcription request always sends `retain_recording=true`. The review checkbox is applied later to provenance metadata; the purge button merely flips React flags, with no deletion call. It can display a permanent-purge assertion without server acknowledgment.

- [Retention request](../frontend/src/domains/clinical-ehr/api/voiceStudio.ts#L88-L106)
- [Call does not pass retention choice](../frontend/src/domains/clinical-ehr/components/voice/AdminVoiceStudioModal.tsx#L241-L253)
- [Metadata flags](../frontend/src/domains/clinical-ehr/components/voice/AdminVoiceStudioModal.tsx#L309-L315)
- [UI-only purge](../frontend/src/domains/clinical-ehr/components/voice/VoiceStudioReviewStep.tsx#L390-L431)

**Impact:** Credentials are exposed to browser code/storage and clinical content can leave the intended processing boundary. UI retention assurances do not match the request contract. No claim is made that a live provider secret was found or that an actual transmission occurred during this review.

**Required change:** Route AI through an authenticated server gateway with server-only credentials, explicit approved-provider selection, policy/consent checks, minimal content, retention constraints and an egress allowlist. Pass retention choice before upload; implement scoped server deletion and show pending/failed/confirmed states. Never assert deletion from local flags.

**Acceptance:** Built assets/storage contain no private provider credentials; the browser can connect only to approved application endpoints. Retention-off is represented in the first request. Purge success requires authenticated server confirmation; failures leave an honest retryable status.

### FE-05 — P1 — Raw background HTTP and mobile routes bypass the shared client

**Verified:** Mounting the global provider starts four origin-relative reads and an SSE connection, without checking auth, role, mock mode or enabled feature. These bypass the client's bearer, tenant and request-ID headers. Same-origin cookies may still accompany raw fetches; absence of headers alone does not prove anonymous backend access.

- [Global reads](../frontend/src/app/store/AppContext.tsx#L538-L600)
- [Polling/SSE lifecycle](../frontend/src/app/store/AppContext.tsx#L602-L646)
- [Configured common-client headers](../frontend/src/core/api/client/httpClient.ts#L26-L60)

The mobile-worker route is rendered without `ProtectedRoute` and the page has no role requirement; record reads/writes and AI processing use direct fetches. Phase flags hiding navigation do not guard that route.

- [Route protection difference](../frontend/src/app/router/AppRouter.tsx#L39-L58)
- [Mobile page setup](../frontend/src/domains/clinical-ehr/pages/MobileWorkerPage.tsx#L16-L32)
- [Direct clinical reads/writes](../frontend/src/domains/clinical-ehr/pages/MobileWorkerPage.tsx#L181-L235)

**Required change:** Start requests only after validated identity/tenant/capability resolution, use one transport, authorize worker roles explicitly, scope every query and cancel on session/tenant changes. SSE needs its own cookie or short-lived stream-auth contract; native EventSource cannot attach arbitrary bearer headers.

**Acceptance:** Guest home and disabled features make zero clinical reads/streams; worker access denies inappropriate roles. All enabled requests carry the agreed context, and old-session responses cannot update new-session state. Backend route/resource authorization remains mandatory; see the companion review.

### FE-06 — P1 — Mutations report local success, swallow errors and duplicate requests

**Verified:** Store commands dispatch first, fire raw HTTP requests and ignore rejection/status. Admin handlers then invoke the service again for bookings, cancellations and invoices. Patient booking marks a local appointment confirmed before awaiting the reservation endpoint; that service catches errors and returns `null`, which the caller does not validate before notification/confirmation.

- [Store booking/cancellation](../frontend/src/app/store/AppContext.tsx#L371-L395)
- [Store invoice commands](../frontend/src/app/store/AppContext.tsx#L416-L491)
- [Duplicate admin writes](../frontend/src/app/admin/AdminDashboard.tsx#L360-L386), [invoice duplication](../frontend/src/app/admin/AdminDashboard.tsx#L409-L417)
- [Patient booking/notification sequence](../frontend/src/domains/scheduling/pages/AppointmentsPage.tsx#L343-L414)
- [Service catches reservation errors](../frontend/src/domains/scheduling/api/schedulingService.ts#L35-L62)
- [Invoice service null fallback](../frontend/src/domains/billing-finance/api/billingService.ts#L15-L32)

**Impact:** Duplicate side effects, stale UI and confirmation without a durable appointment/invoice. Idempotency support exists in the transport but is not used by these paths.

**Required change:** One mutation owner per use case; typed success/error results; explicit pending/failed/confirmed UI; server-issued identity/version and stable idempotency keys. Booking, capacity conflict handling and notification enqueueing should have a coordinated server contract, not independently optimistic client writes.

**Acceptance:** Synthetic 401/403/409/422/500/offline/retry tests show no false confirmation or duplicate mutation. A double-click/retry produces one durable reservation and notification. Failed persistence is visible and retryable.

### FE-07 — P1 — Payment/order simulation is not confined to sandbox mode

**Verified:** Payment initiation errors are swallowed. If the gateway SDK is absent, a generated transaction reference is used; verification errors are also swallowed, and `success: true` is returned even with the backend enabled. The gateway callback resolves client success without awaiting server verification. The payment UI then marks the invoice **processing**, not necessarily paid; it should not be described as proof of settlement.

- [Initiation fallback](../frontend/src/domains/billing-finance/api/paymentGatewayService.ts#L43-L69)
- [SDK callback](../frontend/src/domains/billing-finance/api/paymentGatewayService.ts#L71-L100)
- [Simulation and ignored verification](../frontend/src/domains/billing-finance/api/paymentGatewayService.ts#L103-L141)
- [Processing-state update](../frontend/src/domains/billing-finance/modals/PayConsultationModal.tsx#L61-L99)

Checkout separately generates courier/tracking/order identifiers using a timeout/randomness, shows local success and only then asynchronously syncs an order, ignoring the server response identity: [checkout](../frontend/src/domains/dispensary-pharmacy/modals/CheckoutModal.tsx#L97-L144), [cart submission](../frontend/src/domains/dispensary-pharmacy/pages/CartPage.tsx#L30-L51).

**Required change:** Fail closed when real gateway/order services are unavailable; isolate sandbox adapters. Use server-calculated totals, server order IDs, hosted/tokenized payment fields, signed verification/webhooks and a server-authoritative payment state machine.

**Acceptance:** No SDK, failed create-order, invalid signature, rejected verification or failed fulfillment never produces a fabricated transaction/tracking success. Client refresh/retry reconciles to the server's status.

### FE-08 — P1 — Media upload and capture flows do not guarantee durable content

**Verified:** `coreFetch` always defaults `Content-Type` to `application/json`, including a clinical `FormData` upload. The browser therefore cannot supply the normal multipart content type/boundary. The storage adapter catches errors and returns a fabricated media URL even in live mode.

- [Unconditional JSON header](../frontend/src/core/api/client/httpClient.ts#L33-L59)
- [Multipart upload and fallback](../frontend/src/domains/clinical-ehr/api/clinicalStorageService.ts#L10-L42)

The general clinical-media modal stores only a preview URL/metadata; it substitutes stock-image or voice-marker values when no preview exists. Object URLs are revoked on cleanup, so they cannot be durable clinical storage. The mobile image pipeline registers hash metadata, not image bytes, before the UI says the prescription is recorded.

- [Media metadata submission](../frontend/src/domains/clinical-ehr/modals/ClinicalMediaUploadModal.tsx#L67-L128)
- [Hash-only request](../frontend/src/domains/clinical-ehr/api/imageUploadPipeline.ts#L111-L123)
- [Mobile success message path](../frontend/src/domains/clinical-ehr/pages/MobileWorkerPage.tsx#L94-L113)
- [Separate prescription raw upload](../frontend/src/domains/clinical-ehr/api/clinicalService.ts#L47-L54)

**Required change:** A single authenticated upload lifecycle should validate, transfer bytes, receive an immutable object reference, authorize retrieval and confirm attachment persistence. Do not set a multipart header manually. Keep preview state separate, enforce content/size checks server-side, and never replace failed clinical content with stock assets.

**Acceptance:** Reload retrieves the exact uploaded bytes through authorized access; expiry/denied access/failed upload is represented truthfully. Hash registration alone is not upload success. Multipart contract tests inspect the boundary/body.

### FE-09 — P1 — Tenant identity, feature settings and remote configuration can diverge

**Verified:** ThemeProvider switches a React tenant and broadcasts an event, while each HTTP request independently resolves a tenant from window/hostname context. The no-argument resolver does not consume ThemeProvider's selected tenant or an authenticated user's hospital membership. The remote config loader is defined but has no production call site; ThemeProvider boots from bundled/local overrides. That loader also supplies an already-prefixed `/api/v1/...` path to `apiFetch`, whose configured base normally already contains `/api/v1`.

- [UI tenant switch](../frontend/src/core/tenancy/branding/ThemeProvider.tsx#L99-L119)
- [Request tenant resolution](../frontend/src/core/api/client/httpClient.ts#L26-L38)
- [Resolver inputs/fallbacks](../frontend/src/core/tenancy/identity/tenantResolver.ts#L18-L56)
- [Unwired remote loader and prefixed path](../frontend/src/core/tenancy/configuration/tenantConfigService.ts#L7-L30)
- [Default API base](../frontend/src/core/config/env.ts#L6-L15)

Updates are optimistically persisted locally, backend errors are swallowed, and feature gates are partly global phase flags and partly tenant booleans. Missing provider context even defaults `isFeatureEnabled` to true: [update path](../frontend/src/core/tenancy/branding/ThemeProvider.tsx#L164-L173), [fallback](../frontend/src/core/tenancy/branding/ThemeProvider.tsx#L252-L264).

**Required change:** One validated tenant/session context supplies theme, API, cache keys, entitlements and audit context. Load a versioned server capability/config snapshot before rendering protected features; fail closed on unknown identity/capability. Validate the full shape, not just a handful of branding fields. Show unsaved/failed configuration separately from confirmed state.

**Acceptance:** Switching tenants changes API context and all feature state atomically; delayed responses are discarded. Fresh-browser and second-device tests obtain the same server-confirmed settings. URL composition tests cover configured and same-origin bases without doubled prefixes.

### FE-10 — P1 — Error telemetry is not a reliable PHI exclusion boundary

**Verified:** The sanitizer matches token/card/identifier/contact-like patterns, but not arbitrary names, symptoms, diagnoses, clinical prose or opaque resource IDs. Error messages/stacks are sent. Caller-supplied route/source values bypass that sanitizer; pathname handling removes a query but does not normalize IDs to route templates. Automatic global listeners are initialized before application/consent UI.

- [Pattern-based redaction](../frontend/src/core/observability/telemetry.ts#L12-L27)
- [Payload construction and transmission](../frontend/src/core/observability/telemetry.ts#L118-L179)
- [Global listener initialization](../frontend/src/main.tsx#L5-L12)
- [Automatic capture](../frontend/src/core/observability/telemetry.ts#L210-L219)

Audit logging accepts arbitrary `details`; an export handler includes a patient-name field. Audit writes are best effort and return a local entry even after server failure: [export details](../frontend/src/domains/clinical-ehr/modals/ViewCaseRecordJsonModal.tsx#L18-L26), [audit persistence](../frontend/src/core/observability/auditClient.ts#L34-L78).

**Required change:** Use an allowlisted technical event schema: error code, build ID, route template, opaque incident reference and bounded stack metadata without arbitrary message bodies. Keep clinical audit separate, access-controlled and server-derived. Document purpose/retention/consent basis; do not assume a cookie banner governs these calls.

**Acceptance:** Synthetic names, dates, clinical narrative, nested errors, URLs, credentials and provider failures are absent from captured telemetry payloads. Audit delivery failures are visible/reconcilable, and clinical audit cannot be disabled by removing a UI callback.

### FE-11 — P1 — Architecture checks pass despite meaningful boundary violations

**Verified:** The architecture script enforces selected literal import-string patterns, not a resolved dependency graph. It blocks core/shared imports of app/domains and cross-domain deep imports, but does not forbid **domain → app** imports, cycles, direct browser HTTP, mocks in production, feature-off side effects or public barrels exposing every UI/service implementation. The import regex does not parse `import(...)` or `require(...)` dependency edges. Tests use similar regex checks; their cross-domain rule checks aliases but not relative paths.

- [Checker extraction and rules](../frontend/scripts/check-architecture.mjs#L39-L129)
- [Weaker test cross-domain rule](../frontend/src/tests/architecture/architectureBoundaries.test.ts#L100-L120)
- [Domain imports app store](../frontend/src/domains/clinical-ehr/pages/VisitSummaryPage.tsx#L1-L17)
- [Governance public API exports app-backed dashboard](../frontend/src/domains/tenant-governance/index.ts#L21-L24), [back-reference](../frontend/src/domains/tenant-governance/pages/AdminDashboard.tsx#L1-L2)

**Impact:** The passing check certifies folder-import conventions, not independent deployability, removability or data isolation. Domain public-barrel imports can pull the composition root back into a domain, and foundational files can indirectly export mock data through [core config](../frontend/src/core/config/index.ts#L1-L12).

**Required change:** Use a resolved TypeScript-aware graph with explicit layer policies and cycle detection. Domain code must not import app composition; cross-domain contracts should be narrow and preferably type-only. Cover aliases, relatives, re-exports, dynamic imports and forbidden network/storage access. Keep public contract exports separate from UI entrypoints.

**Acceptance:** Seeded invalid-fixture tests fail for every forbidden direction, relative/alias/dynamic edge and cycle. Features build without forbidden peers, while approved contract dependencies remain explicit.

### FE-12 — P1 — Test naming overstates behavioral, integration and release coverage

**Verified:** The dashboard “E2E” suite primarily uses `renderToString`, which does not exercise browser effects, idle timers, cross-tab behavior, keyboard focus or request lifecycles. The same file includes unmocked localhost clinical/payment HTTP calls. Generic `vitest run` includes this suite with no explicit opt-in integration selection in the frontend configuration.

- [SSR test harness](../frontend/src/test/DashboardE2EIntegration.test.tsx#L1-L45)
- [Live localhost tests](../frontend/src/test/DashboardE2EIntegration.test.tsx#L154-L179)
- [Default test command](../frontend/package.json#L11-L16)
- [Context slice tests are SSR-based](../frontend/src/test/DomainSlices.test.tsx#L16-L33)

Cache-isolation tests exercise an isolated helper rather than the application lifecycle; the helper/query keys have no production consumers. The token test invokes `clearToken()` directly, so it cannot catch the actual logout bug. “Integration” mapper tests mostly validate formatting and imports.

- [Helper-only isolation tests](../frontend/src/tests/security/tenantCacheIsolation.test.ts#L7-L36)
- [Mapper integration tests](../frontend/src/tests/integration/domainPublicApiIntegration.test.ts#L11-L36)
- [Unused cache helper](../frontend/src/core/api/query/queryClient.ts#L1-L26)

Both application test directories are excluded from `tsc -b`; no separate test typecheck or browser test runner configuration is present in the frontend files inspected. Strict TypeScript mode is not enabled in the application configuration: [tsconfig](../frontend/tsconfig.app.json#L1-L36).

**Required change:** Default tests must be deterministic and deny unexpected network access. Separate unit/component, mocked contract, disposable integration and synthetic browser E2E jobs. Add test typechecking and lifecycle/race/privacy assertions; retain useful timezone/reducer tests.

**Acceptance:** A clean offline default suite passes without a backend, all unexpected requests fail tests, test code is typechecked, and release gates include real browser role/tenant/feature/offline journeys against disposable synthetic fixtures.

### FE-13 — P1 — Deployment configuration is development-friendly, not a release contract

**Verified:** Mock mode defaults true, the configured API defaults to browser-local HTTP, and two API families coexist: configured-base `/api/v1` calls and origin-relative `/api` calls. Vite development proxying cannot by itself establish the production deployment contract. The development server binds publicly and permits all hosts.

- [Environment defaults](../frontend/src/core/config/env.ts#L6-L15)
- [Transport base variants](../frontend/src/core/api/client/httpClient.ts#L98-L99)
- [Vite bind/proxy settings](../frontend/vite.config.ts#L22-L36)

The HTML CSP meta tag only upgrades insecure requests; it is not a script/connect/frame allowlist. Third-party fonts load at startup, and messaging actions place patient identity/clinical summary fields in a third-party URL. These are egress paths, not proof that any provider agreement or consent basis exists.

- [HTML policy and font connections](../frontend/index.html#L6-L12)
- [External font CSS](../frontend/src/index.css#L1-L5)
- [Messaging identity augmentation](../frontend/src/domains/patient-engagement/api/communicationService.ts#L22-L36)
- [Clinical summary messaging](../frontend/src/domains/clinical-ehr/components/voice/AdminVoiceStudioModal.tsx#L373-L380)

**Required change:** Explicit real-data build mode with validation rejecting mock defaults, private browser env keys, unsupported origins and loopback URLs. Define one public API topology; use strict deployment headers, self-hosted fonts/assets where appropriate and approved messaging workflows. Never expose the Vite dev server as the production service. Validate actual proxy/TLS/CSP settings with the backend/deployment owner; they were not inspected here.

**Acceptance:** An immutable production artifact works from a remote device over HTTPS without loopback requests, direct model calls or unexpected third-party asset traffic. Deep links, API/SSE routing, secure session/CSRF behavior, upload sizes and response cache headers are tested in the intended environment.

### FE-14 — P2 — Global state, broad bundles and full-table synchronization limit scale

**Verified:** One 919-line provider owns unrelated domains, reducer persistence, network synchronization and clock state. Slices are a useful facade, but 34 production files still use the composite hook. Admin tabs are eagerly imported. Full appointment/invoice/visit collections are repeatedly downloaded, sorted/stringified and written to storage; focus, visibility and SSE can trigger additional overlapping syncs.

- [Provider responsibilities](../frontend/src/app/store/AppContext.tsx#L495-L646)
- [Composite context](../frontend/src/app/store/AppContext.tsx#L831-L909)
- [Eager admin imports](../frontend/src/app/admin/AdminDashboard.tsx#L18-L28)
- [Client-side patient pagination and joins](../frontend/src/domains/clinical-ehr/pages/PatientRecordsTab.tsx#L64-L77), [per-row filters](../frontend/src/domains/clinical-ehr/pages/PatientRecordsTab.tsx#L131-L148)
- [Unused pagination contract](../frontend/src/core/api/contracts/Pagination.ts#L1-L16)

The global polling path performs roughly **12–16 collection reads/minute/visible tab**, excluding response time, focus/SSE and initial sync. At 1,000 simultaneous visible tabs that is approximately **200–267 requests/second** before other activity; this is a source-derived estimate, not a load-test result. Jitter reduces bursts but not payload growth or total work.

**Required change:** Route/feature-scoped queries with normalized data, pagination/filtering, deduplication, bounded stale times and cancellation. Invalidate affected resources from SSE instead of refetching every collection; choose polling fallback deliberately. Move domain mutations/state out of app composition, lazily load admin tabs and model/spreadsheet capabilities, and profile before adding virtualization.

**Acceptance:** Synthetic 10,000-record datasets remain responsive; a 50-row page fetches only that page; hidden/disabled/unauthenticated routes make no polling calls; concurrency is bounded to one in-flight request per key. Set bundle and p95 interaction budgets after obtaining the first reproducible build.

### FE-15 — P2 — Reuse is partial; accessibility and domain validation need stronger contracts

**Verified:** Shared controls exist, but the modal lacks focus trap/restoration and reuses a fixed heading ID. Input IDs derived from repeated labels can collide, and error text is not wired with `aria-describedby`/`aria-invalid` by the component. Multiple custom dialog implementations coexist.

- [Modal keyboard behavior and fixed label](../frontend/src/shared/ui/Modal.tsx#L52-L100)
- [Input ID and error behavior](../frontend/src/shared/ui/Input.tsx#L29-L79)
- [Custom portal dialog](../frontend/src/domains/clinical-ehr/components/voice/AdminVoiceStudioModal.tsx#L1-L5)

Internationalization and FHIR modules are foundations rather than end-to-end integrations: text remains inline in pages, several `core/i18n` files re-export a separate tree, and FHIR validation checks only the resource type and ID. Domain “mapper” files often format strings rather than validate wire DTOs.

- [Internationalization re-exports](../frontend/src/core/i18n/index.ts#L1-L3)
- [Minimal FHIR validation](../frontend/src/core/clinical/interoperability/resourceValidation.ts#L3-L6)
- [Formatter-style mapper](../frontend/src/domains/clinical-ehr/api/clinicalMapper.ts#L3-L14)
- [Domain models re-export central types](../frontend/src/domains/clinical-ehr/model/clinicalTypes.ts#L1-L25)

**Required change:** Consolidate accessible form/dialog primitives and migrate incrementally; adopt stable IDs, error associations and reusable field schemas. Move business types to owning domains, validate DTOs at boundaries, use ISO instants plus explicit IANA zones and currency/minor-unit contracts. Do not present FHIR helpers or clinical reference constants as certified interoperability/clinical decision support.

**Acceptance:** Keyboard/screen-reader dialog workflows pass, duplicate controls have unique labels, schema tests reject malformed network payloads, and representative locale/timezone/currency cases preserve meaning. Remove obsolete wrappers only after import-graph and behavioral verification.

## 5. Domain-by-domain wiring and connect/disconnect assessment

| Area | Verified current wiring | Connect/disconnect gap and recommended boundary |
|---|---|---|
| IAM/auth | Service plus AuthContext, login/OTP/register UI, idle warning, role guards. [Public API](../frontend/src/domains/iam-auth/index.ts#L1-L16). | Identity must be validated before any protected feature mounts. Demo code, session termination and browser-profile trust need FE-01/02. Export session hooks/contracts, not a route to app composition. |
| Tenant governance | Local registry/overrides, feature editors, onboarding steps, super-admin APIs. [Registry](../frontend/src/core/config/tenants/index.ts#L16-L55), [services](../frontend/src/domains/tenant-governance/api/hospitalService.ts#L20-L55). | No atomic authoritative tenant/config lifecycle; dashboard re-export points back into app. Separate public branding from administrative integration configuration and never put private provider settings in public config/storage. |
| Scheduling | Slot/timezone engine, calendars, reservation/continuity adapters and local store. [Service](../frontend/src/domains/scheduling/api/schedulingService.ts#L5-L94). | Make reservations authoritative/idempotent; use server pagination and explicit timezone contracts. Disable means route, widgets, queries, subscriptions and mutations all stop, not merely nav removal. |
| Clinical/EHR | Patient/clinician views, voice/model adapters, media and patient-visible JSON filtering. [Public API](../frontend/src/domains/clinical-ehr/index.ts#L1-L21). | Most sensitive boundary: eliminate synthetic live fallbacks, browser model keys, full-record persistence and UI-only purge. Server must return role-specific DTOs and authorize object retrieval. |
| Dispensary/pharmacy | Inventory/order adapters, cart slice, spreadsheet import/export, batch orders and checkout. [Services](../frontend/src/domains/dispensary-pharmacy/api/dispensaryService.ts#L4-L34). | Cart has a tenant feature gate, but simulated fulfillment and mixed global phase flags remain. Export narrow inventory/order contracts; load spreadsheet parser only on demand and cap/validate imported rows. |
| Billing/finance | Invoice API, gateway abstraction, reconciliation and receipt controls. [Gateway](../frontend/src/domains/billing-finance/api/paymentGatewayService.ts#L42-L141). | Server-authoritative totals/status and hosted payment entry are mandatory. Billing history visibility, checkout permission and settlement authority must be separate capabilities. |
| Patient engagement | Local rule/intent chatbot UI, consent UI, feedback storage, external messaging and notification adapters. [Communication service](../frontend/src/domains/patient-engagement/api/communicationService.ts#L4-L58). | The chatbot's presence does not establish a governed external AI integration. Scope feedback by patient/tenant, persist via an authorized service, and distinguish optional third-party messaging from essential care. |
| Core/shared | Transport, tenancy, timezone, observability, clinical foundations and UI primitives. [Core export example](../frontend/src/core/config/index.ts#L1-L12), [shared exports](../frontend/src/shared/index.ts#L1-L2). | Core must remain domain-independent and mock-free; shared must stay business-agnostic. Reject direct storage/network access outside approved adapters and consolidate duplicate i18n/compatibility seams gradually. |

### What “feature off” must mean

At present, top-level route selection, nav arrays, phase constants, tenant flags and admin-modal composition are separate mechanisms. The [route metadata](../frontend/src/app/router/routes.config.ts#L3-L15) is not consumed by [the active router switch](../frontend/src/app/router/AppRouter.tsx#L26-L69). It even advertises different medical-record, super-admin and privacy paths than the parser's canonical families: [parser](../frontend/src/app/router/routeParser.ts#L46-L90). The patient record page has its own auth check, but that does not make the unused metadata authoritative.

Introduce one **feature registration contract**:

```text
FeatureDefinition
  id + capability + required roles + dependency IDs
  lazy routes + navigation entries + optional dashboard widgets
  domain provider/query registration + start/stop subscriptions
  mutation permissions + purge/dispose hook
```

- The composition root resolves enabled features from a validated session/capability snapshot. Domains do not import app state.
- Register each route/nav/widget from the same definition; deny deep links when unavailable.
- A disabled optional feature mounts no provider, starts no timer/network stream and retains no sensitive feature-local state.
- Define dependency semantics: e.g. checkout requires commerce and payments; medical-record access does not require purchasing. Missing dependency yields a clear unavailable state, not an implicit re-enable.
- Disable/re-enable cancels in-flight operations, disposes local state, reconciles pending server mutations and reloads fresh scoped data.
- Test isolated builds/fixtures with pharmacy, voice, billing or engagement omitted. A global feature flag is not an authorization control; the server must enforce capabilities and resources.

## 6. Architecture-checker coverage matrix

| Concern | Current script | Existing test coverage | Required extension |
|---|---|---|---|
| Core/shared → app/domain static imports | Selected string patterns checked | Similar regex checks | Resolve normalized paths and transitive public entrypoints. |
| Domain → other domain internals | Alias and relative static paths checked | Alias deep paths only | Unify script/test rules and verify approved contracts. |
| Domain → app | **Allowed** | Not prohibited | Fail the 31 observed file dependencies after staged migration. |
| Dynamic imports / require / nonliteral loading | Not AST-resolved | Not comprehensively covered | Resolve literal dynamic edges; prohibit uncontrolled nonliteral module loading. |
| Cycles / domain public barrels | Not checked | Barrel file presence/formatters | Detect cycles and prohibit composition-root re-exports. |
| Direct fetch/storage/provider calls | Not checked | Helper tests only | Restrict side effects to explicit adapters with policy tests. |
| Feature-off / tenant/auth transition lifecycle | Not checked | No browser lifecycle proof | Synthetic component/browser tests with network/storage assertions. |
| Production mocks, private env exposure, endpoint drift | Not checked | Not a release gate | Artifact/config checks and mocked contract tests. |

The checker should be an explicit CI gate alongside—not instead of—typecheck, lint, behavioral tests and a production build. [Current scripts](../frontend/package.json#L6-L16) do not make `build` depend on `check:arch` or tests.

## 7. Target architecture

```text
app (composition only)
  boot: config → validated session → authorized tenant → capabilities
  feature registry + route registry + navigation + error boundaries

core (business-independent platform)
  session/tenant context + one HTTP transport + request epoch/cancellation
  technical telemetry allowlist + cache policy + runtime config validation

domains/<feature>
  contracts/      public DTOs/events/ports; no app imports
  model/         domain types, schemas and pure rules
  api/           authenticated typed query/mutation adapters
  application/   use-case orchestration and lifecycle
  ui/            lazy feature routes/widgets, local ephemeral state
  index.ts       deliberately narrow public contract

shared
  accessible UI/forms, formatting and generic hooks; no clinical persistence

server boundary (contract, not reviewed implementation here)
  authoritative auth/tenant/resource permissions and capability enforcement
  role-minimal patient DTOs + clinical audit + media/retention API
  AI/provider secrets and egress policy + booking/payment state machines
```

### State and transport rules

1. **Server state:** scoped by tenant, authenticated principal/session, resource, filters and version; paginated; request-deduplicated; bounded retention. The current unconsumed cache helper is not a query system and should not be mistaken for one.
2. **UI state:** local to feature/view; retain only non-sensitive preferences across sessions. Split auth/navigation providers from clinical/server state.
3. **Transport:** one base/path policy; `FormData`/JSON/empty response handling; typed validation/error codes; timeouts; cancellation; safe retries; centralized 401 termination; idempotency for retryable mutation workflows.
4. **Lifecycle:** increment a session/tenant epoch before clearing state, abort old requests and refuse stale responses. Stop SSE/polling and dispose feature state. Do not perform storage/network/history side effects inside reducers.
5. **Contracts:** generated or explicitly schema-validated DTOs rather than generic `as Promise<T>` casts. Separate staff/patient views; tenant headers are context, not proof of authorization.
6. **Clinical safety:** preserve raw-source provenance securely server-side where approved; no synthetic facts in live workflows. AI output is an untrusted draft requiring validation and clinician approval.

### Backend/deployment assumptions requiring joint sign-off

These are interface requirements, not frontend verification of backend behavior. Use the [backend review](BACKEND_ARCHITECTURE_REVIEW.md) for implementation findings.

| Contract | Frontend requirement / integration acceptance |
|---|---|
| Session | Validated session/profile endpoint, expiry/refresh/revoke behavior, cookie vs bearer choice, CSRF rules and role/tenant membership. |
| Tenant/capabilities | One canonical config endpoint/base, public-safe response schema, versioning, authorized tenant switch and disabled-feature behavior. |
| Clinical queries | Stable patient IDs, tenant/resource filters, pagination, patient-minimal versus staff DTOs, cache headers and non-disclosing error responses. |
| Booking | Atomic availability/reservation, conflict status, idempotency, canonical instants/timezone and durable notification enqueueing. |
| Billing/orders | Server totals, immutable order references, signed gateway verification/webhooks and explicit pending/settled/failed state transitions. |
| Media/recordings | Authorized upload/download/delete, content validation, object/recording ID, retention choice before ingest, confirmed deletion and audit evidence. |
| AI/communications | Approved server-side provider configuration, egress/retention policy, patient communication controls and no public secret-bearing config. |
| Hosting | Same-origin API/SSE topology or fully specified cross-origin policy, TLS/security headers, deep-link fallback, upload/time limits and static cache strategy. |

## 8. Implementation roadmap

Effort/order below are planning recommendations, not completed changes. Use small migrations with regression tests rather than a big-bang rewrite.

| Phase | Work and accountable role | Dependencies | Exit evidence |
|---|---|---|---|
| 0 — Contain real-data exposure | Frontend lead + clinical/privacy owner: disable demo entrypoints in real-data builds, remove live synthetic fallbacks, suspend direct model egress and misleading purge/financial success; restrict release access. | None; production use remains blocked. | FE-01/03/04/07 behavior tests fail closed; explicit written sandbox/real-data distinction. |
| 1 — Correct identity/data lifecycle | Frontend/platform + backend owners: implement validated session/tenant context, unified logout, purge/abort/epoch handling, minimal clinical DTOs and authenticated worker routes. | Phase 0; agreed auth/tenant contracts. | User/tenant/tab/race isolation matrix passes; no persistent clinical payloads or browser provider secrets. |
| 2 — Correct transport/use cases | Domain owners: consolidate fetches; eliminate duplicate writes; typed errors/status; multipart/durable media; authoritative booking, billing, AI retention and deletion. | Phase 1; backend contract fixtures. | Success requires a durable acknowledgment; synthetic failure/retry/conflict tests and end-to-end contract evidence pass. |
| 3 — Make features genuinely optional | Frontend architecture owner: introduce registry, narrow public contracts, remove domain→app edges, isolate providers, use route-scoped queries and lazy admin tabs. | Phases 1–2 establish stable ports. | Feature-off tests show no route/mutation/background traffic; checker fixtures catch forbidden edges/cycles. |
| 4 — Scale and release hardening | QA/performance + deployment owners: offline-safe tests, browser lifecycle/a11y, schema/test typecheck, bundle/load budgets, approved immutable artifact, rollout/rollback exercise. | Prior phase acceptance plus joint backend sign-off. | All release gates below pass and reproducible evidence is archived without patient data. |

## 9. Testing runbook

### Safe execution policy

Use only a disposable synthetic environment, never a workstation/backend containing patient data. The default test script currently includes live localhost reads/writes. Do not rerun it after installing dependencies until that suite is explicitly isolated or all network requests are intercepted. The attempted run in §2 stopped before execution.

1. Review the dependency manifest/lockfile and lifecycle scripts in an approved environment. Dependencies were **not** restored in this review. A clean dependency install belongs in a controlled CI job, with a pinned runtime, approved registry and no patient data/production credentials.
2. Run the existing independent static gates:

   ```sh
   npm --prefix frontend run check:arch
   npm --prefix frontend run lint
   npm --prefix frontend run typecheck
   npm --prefix frontend run build
   ```

3. A narrow, presently source-inspected pure scheduling/architecture subset is:

   ```sh
   npm --prefix frontend run test -- \
     src/test/TimezoneScheduling.test.ts \
     src/tests/architecture/architectureBoundaries.test.ts
   ```

   This is a recommended command, **not an executed/pass result**. Keep outbound network denied even for selected suites.
4. Before permitting `npm --prefix frontend run test` as the offline gate, separate the live HTTP tests from `DashboardE2EIntegration.test.tsx`, supply explicit test environment/setup, fail on unhandled requests, and add independent test-file typechecking. A live integration job must be opt-in and target a disposable fixture API.
5. Run browser journeys with fresh synthetic identities and intercepted/fixture APIs. SSR output assertions are supplemental, not substitutes for these journeys.

### Required synthetic regression matrix

| Layer | Scenarios that must fail on the current design and pass after remediation |
|---|---|
| Identity/session | Demo controls absent in real mode; local profile cannot grant a session; 401/explicit/idle/cross-tab logout clears all token copies and state; refresh cannot revive logout. |
| Tenant/user isolation | Same-origin A→B users and tenants, second tab, reload, feature-local modal state, late network response, pending upload and SSE reconnect; no prior-scope payload becomes visible. |
| Features/routes | Direct URL/back/forward plus nav/tab/widget for every role and feature off/on; disabled features register no subscriptions, queries or mutations; dependency-off behavior is explicit. |
| Reservations | Double-click, concurrent slot reservation, 409 conflict, timeout after server commit, retry with same idempotency key and email/calendar failure; one authoritative reservation. |
| Billing/commerce | Missing SDK, create-order/verify failures, invalid signature, cancellation, delayed webhook, duplicate webhook and reload; no fabricated receipt, tracking or paid status. |
| Clinical/AI | Empty/unsupported audio, unavailable daemon/provider, absent key, invalid model JSON, content containing instruction-like text; no synthetic clinical record in live mode and no unapproved egress. |
| Media/retention | Valid/oversize/mislabelled file, multipart body, byte integrity after reload, authorization/expiry, retention-off before upload, purge failure/success; UI reflects durable server state. |
| Privacy/telemetry | Names, contact-like fields, patient IDs, diagnoses, free text, URLs and nested errors in synthetic fixtures; inspect captured telemetry for allowlisted technical fields only. |
| Accessibility | Keyboard-only dialog open/trap/Escape/close/restore, unique labels and error associations, zoom/mobile layouts, screen-reader announcements and print-target isolation. |
| Scale/resilience | 10,000 synthetic records with server pagination; rapid filter changes; offline/reconnect; hidden tab; multiple tabs; stale chunk during unsaved form; bounded requests and no silent data loss. |

## 10. Deployment and rollback runbook

This is a target release procedure, **not a statement that deployment was executed**. Actual infrastructure is owned by the companion review.

### Before artifact creation

1. Resolve P0s and affected P1s, agree the contract table, and use only synthetic staging data.
2. Validate real-data configuration explicitly: `VITE_USE_MOCK_DATA=false`, intended application environment and supported API/voice origin values. Never set private model/service keys in `VITE_*`: these are public build inputs, not a secret store.
3. Prefer a single same-origin API contract. Current relative `/api/*` and configured-base calls must both be accounted for until migration; no remote browser should contact its own localhost. Confirm frontend build-time settings match the deployed artifact, not only container runtime environment.
4. In approved CI, restore pinned dependencies, run static/behavioral gates, build once and promote the same checksummed artifact. Capture build ID, dependency inventory, test results and compressed bundle sizes; do not put credentials or clinical fixtures in logs/artifacts.

### Hosting verification

5. Serve the built `frontend/dist` using the production static host, not Vite dev/preview as a public service. Configure SPA fallback for valid deep links without returning HTML for missing assets or API errors.
6. Use HTTPS and agreed cookie/CSRF rules. Set an enforced CSP with narrow script/connect/img/font/frame/media rules, suitable framing/referrer/content-type policies, and production-specific permissions for microphone/camera. The current upgrade-only meta policy is not sufficient.
7. Give hashed static assets long immutable caching, the HTML/manifest a revalidation policy, and authenticated clinical API/media responses a privacy-appropriate no-store/private policy. Retain prior hashed chunks during rollout. Confirm upload limits and long-running transcription/SSE timeouts with deployment owners.
8. Test patient, clinician, platform and worker deep links; guest denial; tenant switch; booking conflict; media round trip; payment failure; retention/purge acknowledgment; telemetry redaction; approved outbound destinations only.

### Rollout/rollback

9. Canary only after all gates pass; monitor technical error rate, failed mutation counts, unauthorized requests, latency, request volume, audit delivery failures and unexpected egress—without logging clinical content.
10. Use server-confirmed feature flags/kill switches for AI, messaging, pharmacy and payments. Rollback must restore the prior immutable asset set **and** compatible API/capability configuration.
11. Exercise an old-tab/new-release scenario. The current [stale-chunk listener](../frontend/src/core/api/query/cacheReload.ts#L15-L55) auto-reloads after failures, potentially losing unsaved clinical input; a ten-second cooldown is not a complete preservation or rollback strategy. Warn or save an approved secure draft before reload, and test repeated asset failure without an endless reload cycle.
12. On privacy/session failure, stop affected flows, terminate scoped sessions/streams, preserve approved technical/audit evidence, and follow the organization's incident process. Do not export browser storage or clinical logs for ad-hoc troubleshooting.

## 11. Acceptance gates and final readiness

| Gate | Required evidence | Current status |
|---|---|---|
| G0 — Clinical safety/privacy | No live demo privilege, synthetic clinical fallback, browser private provider key, UI-only purge or residual cross-session data; clinical/privacy owner approval. | **FAIL — verified P0 source paths.** |
| G1 — Identity and tenant isolation | Browser lifecycle/race matrix plus server resource authorization/minimal DTO confirmation. | **NOT DEMONSTRATED.** Frontend lifecycle gaps verified; backend sign-off required. |
| G2 — Transactional correctness | Exactly one acknowledged booking/order/mutation; durable media bytes; server payment/retention state; all failure cases covered. | **FAIL — optimistic/null/simulated success paths verified.** |
| G3 — Static quality | Build, lint, application/test typecheck and strengthened architecture checks pass in approved clean CI. | **BLOCKED** for build/lint/typecheck; existing limited architecture script passed. |
| G4 — Automated behavior | Offline default tests plus explicit disposable integration/browser suites; unexpected network denied; no real patient fixtures. | **BLOCKED** by missing runner; current suite separation insufficient. |
| G5 — Feature modularity | Route/nav/widget/provider/network lifecycle from one registry; optional feature removal builds/tests; no domain→app edges. | **FAIL — coupled state/facades and independent gates remain.** |
| G6 — Deployment/performance | Reproducible artifact, intended API topology/security headers, bundle/request/interaction budgets, deep-link/canary/rollback evidence. | **NOT DEMONSTRATED.** No production build or deployment executed. |

**Bottom line:** Preserve the existing domain decomposition, shared UI and timezone work, but treat the current application as a prototype undergoing hardening—not as an independently modular, privacy-validated production clinical system. Close identity/data lifecycle and truthful persistence/integration behavior before investing in cosmetic folder restructuring.
