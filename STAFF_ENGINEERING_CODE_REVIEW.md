# Staff Engineering Code Review

**Review date:** 2026-11-29
**Scope:** Current `Homo_project` working tree
**Overall assessment:** This is a substantial, strongly structured prototype with good domain separation and unusually thorough test coverage. It is not enterprise-production-ready. The highest risks are browser-side secret/PHI storage, mutable runtime mode/configuration, split-brain JSON persistence, and authorization boundaries that are stronger in UI intent than in data guarantees.

## Remediation Progress

The findings and evidence below describe the original review. This tracker records subsequent work; unlisted findings remain open or unverified.

| Finding | Status | Evidence and remaining work |
|---|---|---|
| 1. Default JWT signing secret | Remediated | Startup rejects missing, short, and known-default secrets in every environment; the old default cannot verify tokens. Seventeen focused configuration, JWT, and Instagram tests passed, and mock-mode backend startup succeeded. Operators must generate and manage a random secret; the application cannot prove its entropy. |
| 2. Invoice export HTML injection | Partially remediated | Export escapes dynamic values, including legacy records. Nine focused invoice tests and 11 related currency tests passed. Server-generated invoice IDs remain open. |
| 3. Instagram tenant isolation | Remediated for the reported dispatch path | Route and service enforce tenant authorization and check the resolved hospital. Six focused tests passed with a mocked provider; live delivery was not tested. |
| 4. Public, tenant-unbound shipment tracking | Remediated for the reported endpoint in mock mode | Tracking requires authentication and tenant/owner or staff permission checks; real mode returns `503`. Creation binds verified ownership and rejects duplicate IDs atomically. Twenty-eight focused shipment, billing, and JWT tests passed. Legacy orders without verified ownership are unavailable to patients pending migration; browser demo tracking remains local and live courier delivery is unverified. |
| 5. Frontend role state trusts browser storage | Partially remediated | Backend-connected session restoration uses `/auth/session`, not the stored profile or cross-tab role. In real mode, shared authentication dependencies now recheck account and membership state; see the session authorization row below. Demo sessions remain simulated, and the backend remains the security boundary. Frontend suite: 279 passed, 3 skipped; production build and focused backend tests passed. |
| P1.3 Runtime mock switching | HTTP switch removed; mode isolation incomplete | Removed the super-admin mode-switch endpoint and unused frontend wrapper. Backend status, readiness and reconciliation use the same startup-loaded setting as routes, regardless of later environment changes. Production validation rejects mock mode. Twenty-seven focused backend tests, 16 frontend tests and the frontend build/typecheck passed; dependencies were mocked where applicable. Settings remain mutable in-process, and separate adapters, comprehensive real-mode fail-closed coverage, consistent worker configuration and live deployment verification remain open. |
| Doctor partner assignment in profile updates | Remediated for tested update paths | Direct doctor updates reject identity and partner-assignment fields; nested hospital customization rejects partner-assignment fields before saving. Doctor IDs used as customization lookup identifiers no longer overwrite the roster ID, including when a license alias resolves the doctor. Forty-two focused backend tests passed in mock mode, including four targeted cases also run in real mode; storage was mocked. This does not implement doctor transfers, transactional persistence, or prove isolation across other routes. |
| Doctor transfer between partners | Policy selected; workflow not implemented | The user selected a separate destination profile, retained patient history at the source, and resolution of outstanding appointments before source deactivation. There is no cross-deployment transfer workflow or reliable appointment-resolution enforcement yet; existing deletion/deactivation must not be used as if it implements this policy. Partner provisioning, coordinated identity/access, durable appointment checks, audit and failure recovery remain open. |
| Tenant-scoped list and clinical write authorization | Partially remediated | Appointment, invoice and order list filters use the authenticated user's tenant, not client tenant headers; unassigned users and unknown roles receive 403, and staff require the relevant read permission. Patients cannot create visit summaries in synthetic mode; permitted scoped staff can. Seventy-three focused backend tests passed using mocked storage. Appointment reads still load and mirror records before filtering; PostgreSQL tenant predicates, deployment isolation and live end-to-end testing remain open. Invoice and order reads are gated in real mode. See the session authorization row for the scope of membership rechecking. |
| Account-based partner selection | Partially remediated | Demo login selects the mock profile's assigned partner, including after a repeated login or restored profile; the super-admin remains platform-wide. Connected password login no longer sends the previously selected tenant: the server resolves a single active membership and the existing verified-session gate loads its partner after MFA. Real patient login is explicitly rejected instead of being assigned a staff role until patient membership is implemented. Multiple-membership selection, staff dashboards, account provisioning, patient membership, continuous authorization, demo-data isolation and live database/end-to-end verification remain open. Five focused backend tests and the frontend suite (318 passed, 3 skipped) passed; backend storage and connected frontend transport were mocked, and the frontend build passed. |
| Connected session authorization | Partially remediated | Real-mode shared required and optional authentication dependencies and token refresh recheck the active account, verified email, MFA status, assigned partner and role against team storage on each request; changed permissions come from storage. Inactive or changed memberships fail closed, and storage failures return 503. Invalid credentials on optional-auth routes are not treated as anonymous. MFA challenges cannot be refreshed, real refresh tokens expire after 30 minutes, and invitation MFA challenges now contain the user subject. Thirty-four focused tests passed, including password/MFA-to-revoked-membership flow, with database and MFA mocked; targeted Ruff checks passed. Direct token-verifier call sites, every route's authorization policy, atomicity across membership changes, durable multi-worker token revocation, actual database availability and live end-to-end behavior remain unverified. This does not establish tenant isolation or production readiness. |
| Connected session revocation | Implemented; live database verification pending | Connected logout records a session-family revocation; refresh uses a unique database insert to consume the old token and preserves the family, and successful MFA consumes its challenge. Required/optional auth and MFA check PostgreSQL-backed revocations and fail closed on storage errors. Logout of an older rotated token revokes descendants; mock mode retains its local behavior. Logout failure clears local credentials and displays a warning that the server session may remain active. Forty-one focused backend tests passed with storage and MFA mocked, including a simulated logout/refresh race; the PostgREST request contract was exercised with an HTTP mock. The frontend suite passed 328 tests with 3 skipped, and the build passed. Migration 008 is not applied or tested against PostgreSQL/PostgREST, and Docker was unavailable. Actual cross-worker and database race behavior, direct token-verifier routes, recovery after response loss, and safe retention/cleanup remain open; session-family revocations are retained indefinitely. Already-running requests cannot be recalled. |
| Mock partner accounts | Demo-only | Reused the existing Agastya admin and two patient profiles, retaining their IDs and partner assignments, and updated the existing platform-admin fixture to `superadmin@demo.com`; no separate demo profile array is used. Assigned accounts no longer see the demo partner switch in navigation. The shared demo password is public and must never be used for real accounts. Form tests cover all four accounts, an incorrect password and the connected-mode no-fallback path. The frontend suite passed 326 tests with 3 skipped, and the build passed. Mock credentials, role switching and local state are not a security boundary or proof of tenant data isolation. Real login does not use these fixtures. |
| Partner team in demo mode | Simulated; connected flow unverified | Demo Team no longer calls the backend: sample roles, the assigned demo admin, custom roles and simulated invitations are shown, with custom data stored per partner in browser storage. Invitations and refreshes do not send email, create accounts or grant access. An isolated browser test saved an invitation and restored it after reload with no team API requests; automated tests cover partner separation, invalid storage and connected-mode no-fallback/retry. Browser storage is not a security boundary. Connected Team still requires backend storage, authentication and live end-to-end verification. The frontend suite passed 356 tests with 3 skipped; build and architecture checks passed. |
| Partner dashboard identity header | Partial; role-specific dashboards open | The admin header identifies the partner, signed-in user and available account role rather than presenting the configured clinic doctor as the current user; location and phone were removed from the header. Focused dashboard and navigation tests passed (39 passed, 3 skipped), the frontend build passed, and the demo was checked at 320px. This is display-only; full role-specific actions, backend authorization and live verification remain open. See the staff workspace row for the first limited staff slice. |
| Staff role workspaces and permissions | Partial; pharmacy inventory read-only | The user approved the existing default permission policy as a starting point and deferred nurse-role access. Staff sign-in and session restoration route to a separate workspace rather than the admin dashboard. Staff with `inventory.read` can view assigned-partner inventory read-only; the server's existing permission and partner checks remain authoritative. Other staff sections, inventory writes and orders are unavailable in this workspace. Connected staff must resolve their assigned partner; unrelated clinical/billing polling is suppressed. A synthetic browser check covered mobile layout and an unauthorized Team URL; the frontend suite passed 365 tests with 3 skipped, the build and architecture checks passed, and one backend test covered allowed, cross-partner and revoked-permission requests with identity and storage mocked. No staff demo login account was added; simulated inventory is shared synthetic data, not tenant-isolated. Real account provisioning, live database and tenant isolation verification, doctor/reception/billing/clinical staff dashboards, nurse policy and comprehensive backend permission enforcement remain open. |
| Staff inventory layout | Implemented | Small screens display inventory as labeled cards; wider screens use a padded, column-aligned table. A synthetic browser check at 320, 375, 700 and 1280 pixels found all eight items visible in the appropriate layout without page or cell overflow. Four focused tests and the frontend build passed. Inventory remains read-only. |
| Responsive and browser compatibility | Audited in part; issues open | Synthetic initial-render smoke checks covered 22 patient/admin/staff/platform routes at 320, 390, 768 and 1440 pixels in installed Chrome and Edge, Playwright Firefox and Playwright WebKit (352 combinations). Six primary admin navigation destinations were exercised at 320, 768 and 1440 pixels in each engine (72 checks). At 320 pixels, patient visit summary, admin billing and admin customization overflow horizontally; customization also overflows at 390 pixels. WebKit failed to load the local HTTP preview because its `upgrade-insecure-requests` policy upgraded module requests to HTTPS; the same synthetic preview loaded over a temporary HTTPS proxy. Installed Safari could not be tested: Safari WebDriver continued to report Remote Automation disabled after the user attempted to enable it. Firefox was a Playwright build; WebKit is not a substitute for actual Safari. These smoke checks do not cover every dialog/action, backend integration, real devices, browser versions, zoom, landscape or accessibility; no full support or production-readiness claim is made. |
| Warm dashboard performance | Local synthetic target met for measured paths; production open | Removed the patient records page's 400 ms content fade and replaced the 319 KB browser icon with a 1.9 KB icon derived from the same logo. In a local Chrome demo, 30 measured warm navigations per destination gave worst destination p95 of 32.1 ms desktop and 88.9 ms with 4× CPU slowdown and throttled network. Twelve destinations per profile covered the nine admin tabs, patient records, read-only staff inventory and platform console. All 720 measured transitions reached their data markers; no page crashes or uncaught page errors were recorded. The throttled run reported 232 aborted favicon requests during repeated navigation; preview cache headers and deployed browser behavior still need investigation. A prior throttled stress run with the larger icon timed out warming patient records after queued icon requests. These results do not cover cold loads, real APIs, backend capacity, long-session memory, other browsers or devices, or unimplemented staff dashboards, and cannot guarantee zero crashes. Method, individual results and remaining work are in the [frontend architecture review](doc/FRONTEND_ARCHITECTURE_REVIEW.md#warm-dashboard-performance-local-synthetic-demo). Fourteen focused tests passed, with 3 skipped, and the demo build passed. |
| Frontend deployment updates | Partial; hosting and retention open | Builds now carry a unique version manifest. Active tabs check for updates, display a notice and require confirmation with an unsaved-work warning; chunk failures no longer force a reload. Nginx configuration distinguishes hashed assets, unversioned files and the version manifest. At 320 and 1440 pixels, two synthetic Chrome tabs preserved unsaved input when a test server switched between two builds; an intentionally failed lazy chunk produced a notice without reloading. The test server simulated old-asset retention; the current container image does not implement it. Production hosting is undecided, and real Nginx/CDN headers, atomic multi-replica rollout, rollback, API compatibility, urgent-update policy and approved draft recovery remain unverified. A section failure can itself discard its unsaved state. Frontend suite: 371 passed, 3 skipped; production/demo builds, focused lint and architecture check passed. Nginx runtime validation was unavailable because Nginx and the Docker daemon were not running. |
| Mobile admin navigation | Implemented; backend integration not verified | The mobile bar exposes six admin groups and highlights the current group. Dashboard, Appointments, Patients and Supplies now show the same sub-navigation destinations and full labels as desktop, including shortcuts also reachable from the bottom bar; status badges in the Appointments and Supplies submenus remain desktop-only. Mock browser checks verified all 11 submenu destinations at 320px and checked layout at 320px, 375px and 700px. Mobile tab changes scroll content below the sticky header; the three secondary page headings were visible at 320×568. Billing and team routes survive reload. Team API calls failed in an earlier isolated preview because no backend was running, so team data and management were not verified. Thirty-eight focused tests passed with 3 skipped, and the build passed; an earlier frontend suite passed 343 tests with 3 skipped. |
| Function-local imports | Reviewed and cleaned up where suitable | A repository Python AST inventory initially found 26 application/script and 46 test function-local imports. Moved 18 application and 44 test imports to module scope; 8 application imports remain inside optional Google integrations and guarded audit/security paths, and 2 test imports retain lazy application initialization. The changed legacy test modules were imported successfully but their shared-storage fixtures were not run. Sixty-four focused backend tests and 2 configuration tests passed; targeted Ruff and Python syntax checks passed. Frontend dynamic imports were not changed. Python caches imported modules, so this is primarily a clarity change, not repeated module loading. |
| Canonical JWT verifier | Removed internal compatibility alias and wrapper | Removed both `verify_local_jwt` exports and updated clinical routes and tests to use `verify_access_token`; no Python references to the old name remain in the repository. Twenty-one focused JWT, clinical and session tests passed in mock mode, including invalid, tampered, expired, revoked and MFA-pending tokens. External Python consumers were not checked and must update their imports. Other compatibility routes and barrels remain open. |
| 19. Development host settings | Remediated for Vite defaults | The development server binds to `127.0.0.1` and uses Vite's default host restrictions rather than allowing all hosts. A local server returned 200 for localhost and loopback IP and 403 for an untrusted hostname; its listener was bound to loopback. Intentional LAN access requires an explicit host override and any additional hostname must be allowlisted. |
| 22. Loading accessibility | Partially remediated | The shared button sets `aria-busy` and announces loading in a polite live region while preserving its label and disabled behavior; callers can supply a specific loading label. Other controls and async handlers still need individual review, and success/error feedback is not guaranteed by the button. Screen-reader behavior has not been manually verified. |
| 23. Reduced motion | Remediated for CSS motion | A global reduced-motion media query reduces CSS animations and transitions to near-zero duration and disables smooth scrolling. A browser check verified both the reduced and normal settings, including an inline animation. JavaScript-driven or third-party motion is not covered. The frontend suite passed 316 tests with 3 skipped, and the production build passed. |
| P0.1 Browser AI credentials and model egress | Partially remediated | Removed browser model-provider adapters, connection tests, model discovery, endpoint configuration, API-key input and environment-key reads. Startup attempts to delete the four legacy browser keys; operators must remove old frontend environment values and rotate exposed keys, and unvisited browsers/old builds are not cleaned. The offline engine is synthetic-demo-only and real-data scribing remains blocked. Frontend suite: 284 passed, 3 skipped; typecheck and production build passed, with synthetic provider-key values absent from build output. Demo transcription now returns a local synthetic sample without sending audio; see the audio boundary row. A tenant-aware server integration with consent, audit, retention and deletion controls remains open and no live provider was tested. |
| P0.1 Modular multi-provider restoration | In progress | A server-owned, authenticated `GET /ai/providers` catalog lists Gemini, Groq, OpenAI, Anthropic and Ollama, all unavailable. The backend has synthetic-only provider/tenant-secret interfaces and a fixed-input harness, tested with fake adapters and an in-memory tenant-scoped secret store; it is not exposed through an endpoint or a clinical authorization boundary. The UI displays the catalog in backend-connected mode without credentials; no provider/model selection or live connection is implemented. Existing backend provider functions are not a secure orchestrator. Before enabling providers, implement tenant-scoped managed-secret integration (platform undecided), verified authorization, consent, audit, retention and tested error controls. |
| P0.1 Legacy backend provider egress | Direct functions gated; integration still open | Gemini, Groq, OpenAI, Anthropic and Ollama legacy scribe functions now reject direct calls in both modes before creating an HTTP client. Their code is retained for reference, not approved for future activation as-is. Twenty-one focused backend tests passed, including all five providers in both modes and synthetic harness regressions. The browser audio boundary was separately restricted to local samples. |
| P0.1 Browser demo audio egress and provenance | Restricted to local synthetic samples; live audio open | Demo transcription no longer sends or reads audio and does not infer a language; real-data transcription remains unavailable. The UI identifies the timer and sample as synthetic, removes unsupported archive, purge, watermark and verification claims, and no longer adds fabricated audio provenance to new drafts. Twenty focused frontend tests, typecheck, production build and tracked-file whitespace checks passed. The separate evaluation harness still makes a configured service health-check GET and displays hard-coded metrics; it is not a real benchmark. Secure recording, consent, retention, deletion and a server-owned integration remain unimplemented; other AI paths are not comprehensively gated. |
| P0.1 AI keys in tenant configuration | Partially remediated | Hospital creation, onboarding and configuration updates reject supplied AI credentials, including empty key fields. Non-secret settings use only `llmConfig` with `provider`, `modelId` and `endpointUrl`; old flat/snake_case AI fields are rejected rather than translated. The naming slice passed 52 focused backend tests, 10 frontend tests and frontend typecheck. Existing keys in tenant records are not migrated or automatically deleted; rotate exposed credentials and perform an approved migration once a tenant secret store is selected. |
| P0.1 AI configuration naming verification | Verified for tenant configuration | Searched backend and frontend tenant-configuration code and inspected field names in the local hospital store: non-secret settings use the canonical names. Obsolete browser model-selection storage constants were removed; credential-key names remain solely for startup cleanup, and old names in negative tests verify rejection. The separate clinical parsing API and legacy provider request bodies still use `model`; these are not tenant configuration aliases and do not enable live provider calls. Nineteen backend and 10 frontend tests passed, as did frontend typecheck. Existing `apiKey` fields in hospital records still require approved rotation and migration. |
| P0.1 Partner AI Governance | Partially implemented; synthetic only | Super admins can grant or revoke `enableAIGovernance` per partner, defaulting to disabled. The scoped partner-admin dashboard can view provider/model metadata and edit it only with a synthetic-mode backend; it neither accepts keys nor reports fabricated usage. The parsing and JEV endpoints enforce the current tenant entitlement; other browser-local demos and AI paths are not comprehensively gated. Fifty-six focused backend tests and 31 frontend tests passed (3 skipped); frontend typecheck, build and architecture check passed. Real provider calls, managed secrets, usage accounting, durable audit, comprehensive authorization and transactional entitlement updates remain open. The JSON store is not a production authorization boundary. |
| P0.1 Client AI keys in clinical parsing | Remediated for the reported parsing path | The JSON parsing endpoint rejects client AI-key aliases, including nested or empty fields, before request-model validation. The parsing and disabled audio-upload OpenAPI schemas no longer advertise a client API key; real clinical processing remains unavailable. Nineteen focused backend and 11 frontend tests passed; the changed service signature remains compatible with its three callers. Existing clients must omit those fields and send JSON. This does not implement a provider integration or secure other API paths. |
| Appointment status and cancellation | Real-mode status changes gated; durable persistence open | The user approved temporarily gating real-mode status changes: the authenticated status route now returns 503 before reading or mutating either store. Synthetic backend behavior remains. Connected cancellation and starting a consultation update the UI only after the request succeeds and display failures; cancellation reasons are not recorded. Fifteen focused backend tests and 26 frontend tests passed (3 skipped), with the frontend build/typecheck. Tests use mock storage or transports, not a live database. Durable tenant-scoped transactional booking, status transitions, capacity checks, cancellation reasons, external calendar handling, cross-tenant integration and real-mode end-to-end testing remain open; other scheduling writes still use split persistence. |
| Backend data visibility | Partially remediated | Connected appointment synchronization applies changes to complete returned records. With frontend mock mode off, initial appointments, blocks, invoices and visit summaries no longer load old browser demo records or react to their storage events. Sync cancels superseded requests, discards responses after session or tenant changes and clears these four domains on login, session restore and logout. Partner inventory has a separate read-only connected path; it requires migration and live verification as described below. Tests use mocked API responses; no live backend or real data was tested. Some real-data endpoints remain deliberately unavailable, synchronization errors are only logged, and client storage writes, other domain/session isolation and backend persistence remain open. This does not verify all APIs. |
| Separate partner deployments and onboarding | Foundation started; provisioning not implemented | The selected model is automated separate application and database deployments per clinic or hospital, initially as local Docker Compose stacks on one centrally managed host for development/testing. The local Compose database host port is configurable; project-scoped volumes and networks and distinct frontend/database ports were checked using the Compose configuration parser, and the frontend Docker build context excludes backend data and environment files. No images or stacks were built or started because the Docker daemon was unavailable, so actual context handling, runtime isolation and startup remain unverified. Existing onboarding creates a hospital record in local JSON and may create a doctor profile; it does not create an isolated deployment, database, or doctor account. The connected UI explicitly reports that the separate deployment has not been provisioned. Its PostgreSQL inventory read is not synchronized with that JSON hospital record. Host-side provisioning architecture, secrets, routing, database migrations, bootstrap access, lifecycle management and live isolation/sync verification remain open. A shared host does not provide production-grade infrastructure isolation by itself. |
| Inventory ownership and backend visibility | Partially remediated; deployment and writes open | The selected design is separate catalog and stock per partner. A new partner-owned table and permission-checked, partner-scoped read endpoint feed a read-only connected admin inventory; malformed, cross-partner and unavailable responses fail explicitly. An empty inventory page now also checks the database partner record: a missing or inaccessible partner returns 503 instead of a misleading empty list. Twelve focused backend tests passed using mocked PostgREST responses; frontend error transport and rendering are tested with mocks. Legacy real-mode inventory reads and writes return 503. The migration has not been applied and PostgreSQL/RLS, PostgREST and live end-to-end behavior are unverified; onboarding still does not provision or synchronize the partner record. Legacy unowned records remain unassigned; migration/assignment requires an explicit decision. Partner inventory creation, edits, stock adjustments, ordering and other simulated dispatch/order paths remain open. Offset pagination is not a consistent snapshot during concurrent changes. |
| All other findings and architectural risks | Open / not yet reverified | Address and verify individually; a passing slice does not establish production readiness. |

**Backend test caveat:** The broader `test_auth_readiness` module has an existing invitation-activation expectation mismatch: it expects `503`, but the current real-mode handler returns `400` for the supplied invalid invitation. Its Google/invite demo cases also require mock mode. The focused session and JWT tests pass.

**Clinical test caveat:** The full `test_clinical_access_scope` module passed in the latest mock-mode JWT run. Earlier real-mode runs reported contract mismatches where clinical access returned `503`; real-mode coverage has not been reverified in this slice. The provider-catalog and AI-gate tests are separate.

**Editor diagnostics caveat:** Pylance reported `reportMissingImports` for FastAPI and Pydantic in the current editor environment. The focused backend tests passed using the project's backend virtual environment.

## Executive Summary

| Priority | Finding | Primary impact |
|---|---|---|
| P0 | Third-party provider credentials are stored and used by the browser | Secret exfiltration and provider billing abuse |
| P0 | Production tenant isolation, durable persistence, and clinical authorization are still incomplete | Cross-tenant PHI/data leakage risk |
| P1 | Runtime mock/real mode was switchable through a process-global setting | HTTP switch removed; adapter separation and worker configuration remain open |
| P1 | Administrative passcodes and customization audit logs are browser-only | Security controls are not server-enforced or trustworthy |
| P1 | Clinical, invoice, appointment, and profile state is duplicated across browser storage and JSON-backed services | Split-brain data and destructive overwrites |
| P1 | Core application state mixes reducer logic with storage side effects | Harder concurrency guarantees and weak data-layer boundaries |
| P2 | Large modules, compatibility facades, repeated phone/WhatsApp/currency logic, and hardcoded demo values increase maintenance cost | Reuse and change-risk issues |

## CORS, Frontend, Performance, and UI Review

### CORS configuration

**Positive findings**

- FastAPI uses an explicit origin allowlist rather than `allow_origins=["*"]`: [`core/config.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/core/config.py:78), [`main.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/main.py:162).
- Credentials are enabled for CORS, but the allowlist remains origin-specific instead of wildcard; this avoids the most dangerous wildcard-and-credentials combination.
- The Vite development server proxies `/api` to the FastAPI process: [`vite.config.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/vite.config.ts:15).
- Nginx sends API paths to FastAPI and disables caching for API responses: [`nginx.conf`](/Users/nitin.dunday/Desktop/Github/Homo_project/infra/nginx.conf:27).

**CORS findings**

#### 18. MEDIUM: Production CORS depends on environment completeness

**Evidence**

- [`core/config.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/core/config.py:78) falls back to a local-development origin list if `CORS_ORIGINS` is absent.
- [`main.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/main.py:162) passes that list directly to FastAPI.
- [`core/config.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/core/config.py:145) validates the JWT/database configuration in production, but CORS validation is not central to the startup status review.

**Impact**

A production deployment that omits `CORS_ORIGINS` may silently use localhost-only origins and reject legitimate deployed frontend hosts. An overly broad manually configured list can also expose credentialed API operations to unintended origins.

**Fix**

Require an explicit HTTPS allowlist in production, fail startup on wildcard or localhost origins, and document that origin entries must not contain paths or trailing slashes.

#### 19. MEDIUM: Development host settings are overly permissive

**Evidence**

- [`vite.config.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/vite.config.ts:15) sets `host: true` and `allowedHosts: true`.

**Impact**

The development server may accept Host header variants and bind broadly on the machine/network. This is not a production CORS issue, but it increases DNS rebinding and accidental-network exposure risk for the demo.

**Fix**

Limit `allowedHosts` to explicit local/preview hostnames and bind to loopback unless remote LAN access is intentionally required.

### Frontend build and performance

**Verified build result**

- `npm run build` completed successfully.
- Total frontend build output was approximately 3.2 MB.
- The largest emitted vendor chunks were:
  - `react-vendor` at 218.84 KB raw / 68.25 KB gzip
  - `validation-vendor` at 244.75 KB raw / 69.21 KB gzip
  - `xlsx-vendor` at 419.39 KB raw / 139.96 KB gzip
- CSS was 136.83 KB raw / 20.11 KB gzip.
- Vite route chunks and manual vendor chunks show active code splitting, but the generated Excel vendor is 420 KB and can dominate a route if loaded eagerly.

**Positive performance patterns**

- [`AppRouter.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/app/router/AppRouter.tsx:5) uses `React.lazy` and `Suspense` for routes.
- [`vite.config.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/vite.config.ts:31) separates React, validation, and Excel vendor chunks.
- [`index.css`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/index.css:109) provides content-visibility and paint/layout containment utilities.
- [`NavBar.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/app/layout/NavBar.tsx:35) memoizes navigation-derived statistics.

#### 20. MEDIUM: Excel and image-heavy features can increase initial or route payload cost

**Evidence**

- [`xlsx-vendor`] is emitted as a 419 KB raw chunk.
- [`ClinicalMediaUploadModal.tsx`] and prescription/dispensary flows contain external and mocked image sources.
- Some UI areas use large data arrays and entire roster/list rendering instead of measured virtualization.

**Impact**

Low-bandwidth hospital/admin devices may see slow route startup or delayed interaction, especially on large clinical schedules and inventory tables.

**Fix**

Load XLSX only inside Excel export/import actions. Verify route chunk loading with real network throttling. Add pagination or virtualization for large appointment, inventory, patient, and roster lists.

#### 21. MEDIUM: Polling and repeated API synchronization can consume bandwidth and CPU

**Evidence**

- [`useAppLifecycle.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/app/store/useAppLifecycle.ts:63) synchronizes appointments, invoices, blocked dates, and visit summaries with polling, focus, and visibility events.
- Polling uses a random 15-20 second delay.
- Storage events and server polling can trigger repeated full-array reducer updates.

**Impact**

Four independent collection requests can run on focus/visibility, and stale responses can compete with local mutations. This also creates repeated JSON/string comparisons and full state replacement.

**Fix**

Use server polling per changed collection or a real event stream, include ETags/`updated_at` cursors, cancel stale requests, and merge entity changes instead of replacing arrays.

### UI and button/accessibility review

**Positive UI findings**

- [`index.css`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/index.css:46) sets iOS-safe viewport sizing, safe-area padding, 16 px form font size, and touch-target styling.
- [`Button.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/shared/ui/Button.tsx:20) provides variants, loading, disabled, focus-ring, and active states.
- [`Modal.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/shared/ui/Modal.tsx:51) implements focus capture, Escape closing, focus restoration, topmost-modal handling, and body scroll locking.
- [`Modal.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/shared/ui/Modal.tsx:109) uses viewport-bounded height and independent modal scrolling.
- Navigation uses responsive Tailwind classes and has desktop/mobile bottom navigation.
- Print isolation rules exist in [`index.css`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/index.css:226).
- Accessibility tests exist for modal behavior in [`ModalAccessibility.test.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/test/ModalAccessibility.test.tsx).

#### 22. MEDIUM: Loading states do not consistently announce progress to assistive technology

**Evidence**

- [`Button.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/shared/ui/Button.tsx:66) renders a decorative spinner with `aria-hidden="true"` but does not set `aria-busy` or expose a status label.
- Several async action handlers only change local loading variables or show no loading state.

**Impact**

Screen-reader users may not know that an action is in progress or has completed.

**Fix**

Set `aria-busy={isLoading}` and an accessible loading label. Announce success/error through the existing toast system with `role="status"`/`role="alert"` semantics.

#### 23. MEDIUM: Reduced-motion preference is not handled

**Evidence**

- [`index.css`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/index.css:149) defines transitions, shimmer, spin, and entrance animations.
- No `prefers-reduced-motion` override was found.

**Impact**

Users with vestibular/motion sensitivities may receive continuous shimmer/spin or animated entrance effects.

**Fix**

Add a global `@media (prefers-reduced-motion: reduce)` override that disables smooth scrolling and nonessential transitions/animations.

#### 24. MEDIUM: Live visual verification is incomplete and API failure handling is poor

**Evidence**

- Browser verification at `http://127.0.0.1:5173` loaded the shell and showed a large red 502-backed API error.
- The browser console reported `/api/geo/detect` and `/api/v1/hospitals?active_only=true` failing while the backend was unavailable.
- The error text exposes an internal request reference and is presented as a major page-level failure rather than a concise unavailable-service state.

**Impact**

Users may see a visually disruptive diagnostic and cannot distinguish a deployment outage from a tenant-not-found or CORS failure.

**Fix**

Use a calm loading/error shell, hide internal references from users, retain request IDs only in logs/support tooling, add retry/backoff controls, and verify desktop/mobile screenshots in CI.

## Findings Verification Status

| Status | Meaning |
|---|---|
| Confirmed source defect | Directly reproducible from source or a failing test run |
| Confirmed wiring/behavior gap | Source paths are connected incorrectly or state changes without server confirmation |
| Architectural risk | Important production readiness risk, but not necessarily a standalone exploit |

The findings below were cross-checked against the current working-tree source. Exact line links point to the implementation that creates or exposes each issue.

## Code Reusability and Duplicate-Logic Review

### Positive reuse patterns

- [`format.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/shared/utils/format.ts:15) centralizes INR, date, time, full-name, and ISO formatting.
- [`currency.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/shared/utils/currency.ts:16) provides reusable frontend precision and currency formatting helpers.
- [`sanitize.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/core/security/sanitize.ts:11) centralizes text, email, phone, pincode, and array sanitization.
- [`currency_utils.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/core/currency_utils.py:1) centralizes country, currency, CLDR, and precision resolution.
- [`apiServiceFacade.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/app/api/apiServiceFacade.ts:1) provides domain-level API composition.
- [`httpClient.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/core/api/client/httpClient.ts:30) centralizes authentication, tenant, request-ID, retry, and error behavior.
- [`Button.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/shared/ui/Button.tsx:20) and [`Modal.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/shared/ui/Modal.tsx:51) provide reusable UI primitives.

### Duplication and reuse findings

#### 25. MEDIUM: WhatsApp URL and phone normalization are duplicated across components

**Evidence**

- [`PatientInviteModal.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/domains/clinical-ehr/modals/PatientInviteModal.tsx:66) strips non-digits and constructs a WhatsApp URL.
- [`AppointmentsTab.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/domains/scheduling/pages/AppointmentsTab.tsx:276) duplicates phone cleanup and URL construction.
- [`OverviewTab.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/app/admin/OverviewTab.tsx:428) adds another hardcoded Indian `91` prefix.
- [`PatientFeedbackTab.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/domains/patient-engagement/pages/PatientFeedbackTab.tsx:333) repeats tenant-phone cleanup.
- [`communicationService.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/domains/patient-engagement/api/communicationService.ts:24) has a separate WhatsApp cleanup implementation.
- Backend services independently build WhatsApp URLs in [`social_media_service.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/services/social_media_service.py:37), [`hospital_service.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/services/hospital_service.py:251), and [`onboarding_service.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/services/onboarding_service.py:215).

**Impact**

International numbers can receive an incorrect extra country prefix, and URL encoding/normalization behavior can diverge.

**Fix**

Create canonical `normalizePhoneForWhatsApp(phone, defaultCountryCode)` and `buildWhatsAppUrl(phone, message, countryCode)` helpers for frontend and backend use.

#### 26. MEDIUM: Demo credentials and identity fixtures are duplicated

**Evidence**

- [`app.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/core/config/app.ts:58) defines fixed demo credentials.
- [`auth_service.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/services/auth_service.py:89) seeds separate fixed credentials.
- [`mocks/accounts.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/mocks/accounts.ts:28) defines additional mock account data.
- Test fixtures repeat synthetic identities, emails, and passwords.

**Impact**

Changing demo identity, tenant assignment, or credential behavior requires updates across independent fixtures.

**Fix**

Centralize mock account identity in an environment-only fixture and generate the backend demo seed from it or one shared schema.

#### 27. LOW: Compatibility aliases increase maintenance cost

**Evidence**

- The former `verify_local_jwt` alias and service wrapper were removed; internal call sites now use `verify_access_token`. External consumers have not been verified.
- Legacy `/api/*` rewriting exists in [`main.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/main.py:312).
- [`billing.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/routes/billing.py:194) retains an `/orders` alias.
- [`clinical_records.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/routes/clinical_records.py:492) retains a prescription-upload alias.
- [`constants.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/core/config/constants.ts:27) is retained as a compatibility barrel.

**Impact**

Aliases enlarge the public contract surface and hide which implementation is canonical.

**Fix**

Inventory alias usage, set removal dates, emit deprecation logging/headers, and retain one canonical route and DTO before removal.

#### 28. MEDIUM: Currency formatting implementations differ

**Evidence**

- [`shared/utils/currency.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/shared/utils/currency.ts:16) uses browser locale and minimum zero decimals.
- [`shared/utils/format.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/shared/utils/format.ts:15) has an INR-specific implementation.
- [`backend/core/currency_utils.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/core/currency_utils.py:113) formats values independently.
- [`backend/routes/billing.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/routes/billing.py:264) concatenates raw symbols and amounts in exports.

**Impact**

The same amount can render differently across UI, API, receipts, and exports.

**Fix**

Define one currency-amount and precision policy. Share catalog metadata and use tested formatters at presentation boundaries.

## API and Transport Review

### API inventory

- The backend mounts domain routers below [`main.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/main.py:275) at the `/api/v1` prefix.
- Source route inventory covers authentication, team/RBAC, scheduling, clinical records, dispensary, billing, communications, hospital governance, feedback, Google reviews, and telemetry.
- The frontend normally sends relative domain paths through [`apiFetch`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/core/api/client/httpClient.ts:30), which appends them to `BACKEND.BASE_URL`, normally `/api/v1`.
- [`serverFetch`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/core/api/client/httpClient.ts:109) is used for same-origin paths such as `/api/visit-summaries` and `/api/geo/detect`; [`main.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/main.py:313) rewrites legacy `/api/*` requests to `/api/v1/*`.
- The central client automatically adds bearer auth, `X-Tenant-ID`, `X-Hospital-ID`, and `X-Request-ID`. Raw `fetch` calls do not inherit these protections.

### Confirmed API wiring gaps

#### 14. HIGH: Raw frontend writes omit central authentication and tenant wiring

**Evidence**

- [`AppContext.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/app/store/AppContext.tsx:205) writes a visit summary using raw `fetch("/api/visit-summaries", ...)`.
- [`AppContext.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/app/store/AppContext.tsx:326) cancels an appointment through raw `fetch`.
- [`AppContext.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/app/store/AppContext.tsx:372), [`AppContext.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/app/store/AppContext.tsx:384), [`AppContext.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/app/store/AppContext.tsx:396), [`AppContext.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/app/store/AppContext.tsx:413), and [`AppContext.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/app/store/AppContext.tsx:422) update invoices through raw `fetch`.
- None of these calls use `apiFetch`, so they omit the bearer token, tenant headers, correlation ID, retry policy, and idempotency support provided centrally.

**Impact**

The reducer applies local success state before the server accepts or persists the mutation. If the server rejects the request or cannot persist it, the browser continues to show a successful appointment, visit, or payment state.

**Fix**

Move these mutations into `apiFetch`/domain service methods. Use server-confirmed state or explicit optimistic updates with rollback.

#### 15. MEDIUM: VoiceStudio calls a frontend-described endpoint that is not in the backend route inventory

**Evidence**

- [`voiceStudio.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/domains/clinical-ehr/api/voiceStudio.ts:77) describes `POST /api/v1/consultations/transcribe-and-structure`.
- [`voiceStudio.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/domains/clinical-ehr/api/voiceStudio.ts:91) calls `${BACKEND.BASE_URL}/consultations/transcribe-and-structure`.
- The current backend clinical route only exposes [`process_consultation`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/routes/clinical_records.py:249) at `/ai/upload-and-parse-audio`, and that route currently returns 503.

**Impact**

The primary backend VoiceStudio route can fall through to the direct local daemon. This creates an undocumented fallback and bypasses the centralized API client and server-side authorization.

**Fix**

Implement one supported, authenticated backend transcription route or remove the fallback contract. Document exact retention, consent, provider, and media-delete behavior.

#### 16. MEDIUM: API success responses are inconsistent and weakly typed

**Evidence**

- Authentication returns `status`, `token`, and `profile`, while several mutations return domain objects directly.
- [`billing.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/routes/billing.py:60) accepts a Pydantic invoice model but returns a raw dict.
- [`hospitalService.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/domains/tenant-governance/api/hospitalService.ts:14) uses a mix of typed response interfaces and `Record<string, unknown>`.
- Several routes return generic dictionaries instead of typed Pydantic response models.

**Impact**

Frontend code must infer response shape, so field renaming and response regressions are easier to miss. The API guide is useful, but Swagger alone does not guarantee runtime wire compatibility.

**Fix**

Define Pydantic success/error response models for public operations and generate or share typed API contracts. Add contract tests that compare frontend `apiFetch` paths and HTTP methods against backend route registration.

#### 17. MEDIUM: Public and authenticated route intent is mixed

**Evidence**

- [`google_reviews.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/routes/google_reviews.py:11) exposes public place-review data.
- [`billing.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/routes/billing.py:159) exposes payment-card/UPI format validation without authentication.
- [`billing.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/routes/billing.py:316) exposes shipment tracking without authentication.
- [`communications.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/routes/communications.py:30) protects email and WhatsApp dispatch with admin authentication, while [`communications.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/routes/communications.py:119) lacks tenant assignment checks for Instagram dispatch.

**Impact**

Public routes must have a smaller and explicit data surface. Shipment tracking and unbound social integrations return or affect data beyond public/demo scope.

**Fix**

Maintain an explicit public/authenticated/internal route matrix. Require auth and ownership for shipment, feedback, clinical, billing, and integration operations.

### API positive findings

- Centralized bearer, tenant, request-ID, and retry behavior exists in the shared frontend HTTP client.
- Domain API facades separate auth, team, clinical, dispensary, billing, scheduling, governance, communications, and feedback concerns.
- Backend routes use Pydantic request models for many booking, billing, auth, hospital, and clinical operations.
- Auth, RBAC, and feedback routes contain tenant-scoping helpers and permission dependencies.
- Frontend tests exist for scheduling transport, holiday transport, hospital governance, upload pipeline, and HTTP retry behavior.

## Confirmed Code Defects and Reproducible Risks

The following findings are concrete implementation defects or reproducible behavior, distinct from general enterprise architecture debt.

### 1. HIGH: A default JWT signing secret enables authentication forgery

**Evidence**

- [`core/config.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/core/config.py:47) defines `ehr-platform-jwt-secret-key-2026-secure-auth` as the fallback `JWT_SECRET`.
- [`core/security.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/core/security.py:135) signs tokens with that setting.
- [`core/security.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/core/security.py:113) verifies tokens with the same setting.
- [`core/config.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/core/config.py:145) only rejects weak secrets during `validate_production()`.

**Reproduction**

Start the backend without `JWT_SECRET`, sign an HS256 payload with `iss: "ehr-platform"`, `aud: "ehr-client"`, a future `exp`, `jti`, and an elevated role, then submit it as `Authorization: Bearer <forged-token>`.

**Impact**

If the fallback is active, the token is accepted. An attacker can forge admin or super-admin claims subject to downstream permission checks.

**Fix**

Remove the fallback and require a cryptographically random secret at startup in every environment.

### 2. HIGH: Invoice export is vulnerable to stored HTML injection

**Evidence**

- [`schemas/billing.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/schemas/billing.py:33) accepts a client-generated invoice `id`.
- [`routes/billing.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/routes/billing.py:264) interpolates `invoice_id` into an HTML `<title>`.
- [`routes/billing.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/routes/billing.py:281) and [`routes/billing.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/routes/billing.py:286) interpolate untrusted or tenant-derived fields.
- [`routes/billing.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/routes/billing.py:313) returns the generated string as `text/html`.

**Reproduction**

Create an invoice with an ID or stored field containing `</title><script>...</script>`, then open `/api/v1/consultation-invoices/{id}/export`.

**Impact**

Script can execute in the application origin and interact with same-origin browser state or authenticated requests. The schema escapes some fields, but invoice ID and several tenant-derived values are not consistently escaped.

**Fix**

Generate invoice IDs server-side and render only with a contextual auto-escaping template or escaped values. Prefer PDF or a server template over hand-built HTML.

### 3. HIGH: Instagram dispatch is not tenant-bound

**Evidence**

- [`routes/communications.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/routes/communications.py:119) verifies only `require_admin_role`.
- [`routes/communications.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/routes/communications.py:131) forwards a caller-selected `hospital_id` to the social service.
- [`social_media_service.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/services/social_media_service.py:186) loads credentials for the selected tenant.

**Reproduction**

A tenant A administrator calls `POST /api/v1/social/{tenant-b}/instagram/send` with a recipient and message.

**Impact**

Tenant B's Instagram account and access token can be used to send tenant-branded DMs.

**Fix**

Compare the target tenant with `user.hospital_id` for non-super-admin callers, and repeat the check in the service layer.

### 4. MEDIUM: Shipment tracking is public and tenant-unbound

**Evidence**

- [`routes/billing.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/routes/billing.py:316) has no authentication dependency.
- [`routes/billing.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/routes/billing.py:323) searches all orders by tracking or order ID.
- [`routes/billing.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/routes/billing.py:325) returns shipment status and details.

**Reproduction**

Obtain or enumerate an order/tracking ID and call `/api/v1/logistics/track/{id}` without a token.

**Impact**

Unauthenticated users may retrieve tenant and shipment information.

**Fix**

Require authentication, derive the tenant from verified identity, and verify patient or staff ownership before returning tracking data.

### 5. HIGH: Frontend role state is stored and treated as trustworthy

**Evidence**

- [`appInitialState.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/app/store/appInitialState.ts:27) restores `authUser` from `localStorage`.
- [`ProtectedRoute.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/domains/iam-auth/components/ProtectedRoute.tsx:188) uses the restored profile to decide UI role access.
- [`ProtectedRoute.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/domains/iam-auth/components/ProtectedRoute.tsx:195) grants admin/super-admin UI based on the profile role.
- [`authService.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/domains/iam-auth/api/authService.ts:17) persists profiles in browser storage.

**Reproduction**

Edit the profile in browser storage to contain `role: "super_admin"`, then refresh.

**Impact**

This exposes elevated UI and navigation even though backend dependencies remain authoritative. Combined with stale, absent, or fallback tokens, it creates authorization inconsistencies and UI confusion.

**Fix**

Persist only non-sensitive display data. Revalidate the session with the server and derive role/tenant claims from validated server responses or JWT payloads.

### 6. HIGH: AI credentials are stored in browser storage and sent directly from the browser

**Evidence**

- [`modelProviders.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/domains/clinical-ehr/api/modelProviders.ts:961) reads keys from `localStorage`.
- [`modelProviders.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/domains/clinical-ehr/api/modelProviders.ts:975) stores keys in `localStorage`.
- [`modelProviders.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/domains/clinical-ehr/api/modelProviders.ts:492) includes the Gemini key in a query string.
- [`modelProviders.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/domains/clinical-ehr/api/modelProviders.ts:588) sends the Anthropic key directly in browser headers.

**Impact**

Secrets can be stolen through XSS or browser tooling and used for provider billing/abuse. Clinical text can bypass server consent, redaction, audit, and tenant policy controls.

**Fix**

Remove provider keys from browser code and storage. Add server-owned provider adapters and tenant-aware consent/audit controls.

### 7. MEDIUM: Billing mutations do not use an explicit idempotency contract

**Evidence**

- [`billingService.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/domains/billing-finance/api/billingService.ts:18) creates invoices with POST and no idempotency key.
- [`httpClient.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/core/api/client/httpClient.ts:30) supports idempotency keys, but the billing service does not pass one.
- [`routes/billing.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/routes/billing.py:60) performs duplicate-ID checks only for an explicit/inferred ID.

**Impact**

A timeout or retry can produce duplicate or ambiguous billing mutations. The UI cannot reliably distinguish committed from uncommitted operations.

**Fix**

Generate a server-accepted idempotency key for invoice/payment mutations and store keyed operation results with a database unique constraint.

### 8. MEDIUM: Appointment and blocked-date synchronization can overwrite authoritative state

**Evidence**

- [`useAppLifecycle.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/app/store/useAppLifecycle.ts:63) polls and dispatches full appointment replacements.
- [`appReducer.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/app/store/appReducer.ts:107) writes appointment arrays directly to `localStorage`.
- [`appReducer.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/app/store/appReducer.ts:128) accepts server-fetched arrays through the same storage path.
- [`routes/scheduling.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/routes/scheduling.py:564) saves JSON and separately attempts Supabase synchronization.

**Impact**

Stale browser state can replace newer state, and JSON/Supabase can diverge without a single transaction or conflict version.

**Fix**

Make one store authoritative. Use `updated_at`/versions and server merge semantics, remove real-mode browser persistence, and return commit/conflict status from one transaction.

### 9. MEDIUM: Browser-only passcodes and audit logs are not security controls

**Evidence**

- [`CustomizationTab.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/domains/tenant-governance/pages/CustomizationTab.tsx:34) defines a default demo passcode.
- [`CustomizationTab.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/domains/tenant-governance/pages/CustomizationTab.tsx:108) loads passcodes from `localStorage`.
- [`CustomizationTab.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/domains/tenant-governance/pages/CustomizationTab.tsx:192) persists audit logs in the same browser.

**Impact**

Passcodes and audit history can be read, changed, or deleted. Backend operations remain vulnerable to direct API calls unless separately authorized.

**Fix**

Replace passcodes with server-side MFA/step-up or RBAC. Send audit events to append-only centralized storage.

### 10. MEDIUM: Demo and real state are selected inconsistently across the application

**Current status:** The HTTP switch was removed and backend mode reporting now uses the startup-loaded setting. Frontend and backend mode configuration remain independent, and real-mode fail-closed coverage is incomplete.

**Evidence**

- [`env.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/core/config/env.ts:16) exposes `USE_MOCK_DATA`.
- The original `hospital.py` switch mutated `settings.USE_MOCK_DATA` at runtime; that route has been removed.
- [`core/security.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/core/security.py:230) grants mock admin permission behavior based on that setting.

**Impact**

Workers can disagree because the setting is process-global and mutable. A single request can change behavior for unrelated requests.

**Fix**

Select the adapter once at startup and expose real/demo deployments as separate configurations.

### 11. LOW: Upload cooldown state is module-global

**Evidence**

- [`imageUploadPipeline.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/domains/clinical-ehr/api/imageUploadPipeline.ts:20) stores `lastUploadTimestamp` in a module-wide variable.
- [`imageUploadPipeline.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/domains/clinical-ehr/api/imageUploadPipeline.ts:91) applies it globally to every upload.

**Impact**

One user's or tenant's upload can activate a cooldown for unrelated uploads in the same browser context.

**Fix**

Key UI cooldown state by authenticated user and tenant, and enforce production rate limits server-side.

### 12. LOW: React tests emit recurring context and update warnings

**Evidence**

- Frontend test execution reports `useToast called outside ToastProvider tree`.
- It reports unwrapped state updates in blocked-date, onboarding, and tenant-theme tests.

**Impact**

Tests may observe intermediate state and become nondeterministic under CI scheduling.

**Fix**

Wrap interactions in `act`/`waitFor`, render components with explicit providers, and fail CI on newly introduced React warnings.

### 13. HIGH: Several real-mode mutations bypass the authenticated API client

**Evidence**

- [`AppContext.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/app/store/AppContext.tsx:205) sends visit-summary writes with raw `fetch`.
- [`AppContext.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/app/store/AppContext.tsx:326) cancels appointments with raw `fetch`.
- [`AppContext.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/app/store/AppContext.tsx:372) and [`AppContext.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/app/store/AppContext.tsx:384) update invoice status with raw `fetch`.
- [`AppContext.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/app/store/AppContext.tsx:396) and [`AppContext.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/app/store/AppContext.tsx:413) update invoice payment state with raw `fetch`.
- These calls only provide `Content-Type` and do not use the central [`httpClient.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/core/api/client/httpClient.ts:30) for bearer auth, tenant headers, request IDs, retries, or idempotency.

**Impact**

Real-mode mutations can fail with HTTP 401/403/404/422 while the reducer immediately records success in browser state. The UI therefore reports a committed appointment, visit, or payment when the server may have rejected or never received the operation. This is both a security-wiring issue and a data-integrity defect.

**Fix**

Route every server mutation through `apiFetch`/domain services. Await and handle HTTP results, and change reducer state only after the server confirms the mutation or through a clearly identified optimistic-with-rollback flow.

## P0 Findings

### 1. AI provider API keys are persisted in browser storage

**Evidence**

- [`modelProviders.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/domains/clinical-ehr/api/modelProviders.ts:961) reads provider keys from `localStorage`.
- [`modelProviders.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/domains/clinical-ehr/api/modelProviders.ts:975) writes keys into `localStorage`.
- The Gemini and Anthropic implementations place credentials directly in browser requests: [`modelProviders.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/domains/clinical-ehr/api/modelProviders.ts:492) and [`modelProviders.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/domains/clinical-ehr/api/modelProviders.ts:588).

**Risk**

Any XSS, malicious dependency, browser extension, or browser-data export can expose provider credentials. Billing is also likely to be attributed to a client-held secret rather than an authenticated server identity.

**Required direction**

Move all provider calls behind server-side, tenant-aware integrations. Store provider credentials in a secret manager or environment secret store on the server. Return only permitted model metadata and approved operations to the browser. If client-side provider use is intentionally retained for a demo, isolate it behind a clear synthetic-data-only feature and visibly prohibit clinical or real-user data.

### 2. Tenant isolation and authorization are not proven as a complete system boundary

**Evidence**

- The backend explicitly keeps JSON fallback, split-brain reconciliation, and on-prem disk storage: [`supabase_service.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/services/supabase_service.py:29), [`supabase_service.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/services/supabase_service.py:324).
- The JSON data store is the primary source of truth with a process-local cache: [`data_store.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/services/data_store.py:24), [`data_store.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/services/data_store.py:69).
- The frontend keeps tenant-scoped and clinical state in `localStorage`, including visit summaries and consultation invoices: [`appInitialState.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/app/store/appInitialState.ts:136), [`appReducer.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/app/store/appReducer.ts:281), [`appReducer.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/app/store/appReducer.ts:335).

**Risk**

Header-derived tenant hints are not a durable isolation boundary. Browser storage and disk fallback can survive across users, devices, and deployments. File-per-hospital filtering and route-level authorization must be consistent across every read/write path; otherwise one missed route or data shape can cross a tenant or patient boundary.

**Required direction**

Define a server-authoritative tenant context derived from verified identity and enrollment. Remove tenant trust in unverified headers except as routing hints for public discovery endpoints. Enforce tenant and patient predicates in repositories, not only route handlers. Before real clinical use, add integration tests that attempt cross-tenant, cross-patient, and direct-ID access for every route family.

## P1 Findings

### 3. Runtime mode switching mutates global process state

**Current status:** The HTTP switch was removed. The Python settings object is not enforced as immutable, and separate adapters have not been implemented.

**Evidence**

- The original super-admin endpoint assigned `settings.USE_MOCK_DATA` directly; it has been removed.
- Auth and route behavior repeatedly branch on the mutable setting: [`auth.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/routes/auth.py:28), [`core/security.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/core/security.py:230).

**Risk**

The setting is global and process-local. In a multi-worker deployment, workers can disagree, and the result of one request can change behavior for unrelated requests. A configuration endpoint should not act as a runtime feature switch.

**Required direction**

Make environment and deployment mode immutable after startup. Build separate mock and real adapters selected at startup, and reject real-feature requests when the adapter is unavailable. Keep per-feature capability flags explicit and server-owned.

### 4. Security passcodes and audit logs are browser-controlled

**Evidence**

- A demo passcode is embedded in frontend code: [`CustomizationTab.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/domains/tenant-governance/pages/CustomizationTab.tsx:34).
- Passcodes and audit logs are loaded from and written to `localStorage`: [`CustomizationTab.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/domains/tenant-governance/pages/CustomizationTab.tsx:108), [`CustomizationTab.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/domains/tenant-governance/pages/CustomizationTab.tsx:192), [`CustomizationTab.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/domains/tenant-governance/pages/CustomizationTab.tsx:303).

**Risk**

A browser user can modify or delete passcodes and audit history. These controls do not prevent unauthorized backend operations and should not be described as enterprise security controls.

**Required direction**

Move protected operations to server-authorized roles and permissions. Store passcode/step-up-verification state with hashed server records. Send audit events to append-only centralized storage and include actor, tenant, trace ID, and signed timestamp.

### 5. JSON disk persistence is not a production data boundary

**Evidence**

- Primary and fallback stores use local JSON files and in-process/OS locks: [`data_store.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/services/data_store.py:31), [`supabase_service.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/services/supabase_service.py:105).
- Reads and writes can automatically create fallback files and reconcile them later.

**Risk**

There is no transaction, schema migration, referential integrity, row-level tenant policy, or single durable commit boundary across all entities. Shared network storage and reconciliation can introduce stale or conflicting records. Disk fallback may mask database outages and make behavior nondeterministic.

**Required direction**

Choose one authoritative persistence model per deployment. Use PostgreSQL transactions and row-level security as the production source of truth. Make mock JSON storage explicitly demo-only and ineligible for real-patient operations. Define and test conflict, retry, and reconciliation semantics if distributed fallback is retained.

### 6. Reducer and application facade mix state, persistence, transport, and UI concerns

**Evidence**

- [`appReducer.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/app/store/appReducer.ts:1) contains both state transitions and repeated `localStorage` writes.
- [`AppContext.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/app/store/AppContext.tsx:49) exposes a very large backwards-compatible application context with auth, cart, clinical, scheduling, billing, and navigation operations.
- [`useAppLifecycle.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/app/store/useAppLifecycle.ts:20) combines storage events, polling, server synchronization, and route/session synchronization.

**Risk**

Side-effectful reducers are harder to test, time, and reason about under concurrent updates. A large facade obscures ownership and makes it easy for domain code to become coupled to unrelated state.

**Required direction**

Keep reducers pure. Move browser persistence and server synchronization into dedicated repository/adapters. Split `AppContext` into domain contexts or composition hooks. Use a query client/cache for server-owned collections and optimistic updates instead of independent polling plus storage synchronization.

## P2 Findings

### 7. Broad exception handling can hide operational defects

**Evidence**

- The backend and frontend contain multiple `except Exception` / `catch {}` blocks, for example [`core/audit.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/core/audit.py:63), [`appReducer.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/app/store/appReducer.ts:17), and [`useAppLifecycle.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/app/store/useAppLifecycle.ts:27).

**Risk**

Silent catches hide corrupt state and storage failures. Some paths can appear successful while the data was never committed.

**Required direction**

Catch narrow exceptions, log structured context, and surface retry/failure states. Distinguish expected unavailable storage from corrupt payloads or programmer errors.

### 8. Frontend and backend contain repeated domain formatting and contact logic

**Evidence**

- WhatsApp URL construction is repeated in the scheduling, patient feedback, and invitation areas, for example [`AppointmentsTab.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/domains/scheduling/pages/AppointmentsTab.tsx:276).
- Demo phone values are repeated across frontend configuration and backend tenant/service defaults, for example [`hospital.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/routes/hospital.py:627) and [`hospital.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/core/config/hospital.ts:79).

**Risk**

Changes to phone normalization, locale behavior, or tenant contact rules can diverge across surfaces.

**Required direction**

Centralize tenant contact and phone formatting in one frontend utility and one backend value type/service. Keep synthetic values in a mock fixture module rather than production fallback defaults.

### 9. Demo passwords and IDs are hardcoded in active account seeding

**Evidence**

- Backend mock accounts are seeded with fixed admin and patient passwords: [`auth_service.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/services/auth_service.py:89).
- Frontend demo credentials are also fixed in shared configuration: [`app.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/core/config/app.ts:58).

**Risk**

Fixed credentials are a dangerous fallback if mock mode is accidentally enabled or assets are deployed in an unintended environment.

**Required direction**

Generate per-install demo credentials or require an explicit demo account bootstrap. Fail closed in production. Never persist mock credentials in generic configuration or reusable Docker images.

### 10. Module size and compatibility naming add avoidable cognitive load

**Evidence**

- Largest source modules include `supabase_service.py` (842 lines), `scheduling.py` (761), `auth_service.py` (579), `hospital.py` (627), and `modelProviders.ts` (approximately 1,066 lines).
- `AppContext` exports a compatibility router/reducer/domain facade and retains `backwards compatible` naming.

**Risk**

Large route/service modules make authorization review, transaction reasoning, and ownership difficult. Compatibility facades can become permanent hidden dependencies.

**Required direction**

Split by use case and layer: route schemas, authorization, repository/adapter, application service, and response mapping. Set module-size or responsibility lint checks and assign domain ownership to retain the modular-monolith boundary.

## Naming, Style, and Reuse Assessment

### Positives

- Frontend domain folders align reasonably well with business capabilities.
- The frontend centralizes environment access in [`env.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/core/config/env.ts:16), which is a good enterprise pattern.
- Backend route, service, schema, and core folders provide a usable modular structure.
- The HTTP client centralizes headers, tenant hints, request IDs, retries, and basic error mapping: [`httpClient.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/core/api/client/httpClient.ts:30).
- Authorization helpers, audit middleware, request tracing, and architecture tests show intent to enforce conventions.
- TypeScript and Pydantic are used substantially, with domain-oriented tests.

### Areas requiring convention changes

- Use of `default`, `fallback`, `legacy`, and `compatibility` paths is not always explicit about whether the behavior is supported or demo-only.
- Business logic in React reducers and form components should move behind domain services/repositories.
- Storage keys and persistence behavior are duplicated across components and config modules.
- The project has a mix of `camelCase` API payload fields and `snake_case` backend fields; introduce explicit DTO mapping rather than accepting both implicitly.
- Hardcoded strings are used for status values, roles, demo credentials, ports, phone values, and provider endpoints. Move these into validated enums/configuration.
- Large modules should be bounded by responsibility rather than file length alone.

## Dead/Duplicate Code Review

No explicit `TODO`, `FIXME`, `HACK`, or `XXX` markers were found in the reviewed source set.

Potentially redundant or overlapping areas to confirm and then remove:

1. The `verify_local_jwt` alias and service wrapper have been removed; external consumers must migrate to `verify_access_token`.
2. Legacy unversioned `/api/` rewriting and route fallbacks in [`main.py`](/Users/nitin.dunday/Desktop/Github/Homo_project/backend/main.py:313) should be versioned and retirement-dated.
3. Multiple appointment, invoice, visit-summary, and blocked-date synchronization mechanisms coexist: global polling, `storage` events, reducer persistence, and direct service calls.
4. `whatsapp` URL construction is repeated across components and services.
5. Mock/default tenant data appears in both backend JSON/services and frontend tenant constants.
6. Currency utilities were recently split between domain/shared modules; establish one canonical implementation and one test suite.

This is a review-level inventory, not a claim that each compatibility item is unused. Removal requires import/reference and deployment checks.

## Wiring and Boundary Gaps

1. Frontend API and server routes need an explicit contract test matrix with every tenant and role combination.
2. Browser polling can become stale or overwrite state when server writes occur outside the same browser.
3. Billing and invoice state needs server ownership and idempotency. Local status updates must not be the payment authorization source.
4. Mock and real services must expose the same interface but never share fallback state.
5. Real mode should be fail-closed for registration, payment, clinical, upload, and provider operations until durable verification is complete.

## Verification Run

The following checks passed in the current working tree:

- `npm run lint`
- `npm --prefix frontend run typecheck`
- `npm --prefix frontend run test -- --reporter=dot`: 60 test files passed; 270 tests passed; 3 skipped
- `npm run build`: production build completed successfully; Vite transformed 528 modules

API-related frontend coverage that passed includes:

- [`SchedulingTransport.test.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/test/SchedulingTransport.test.ts)
- [`HttpClientRetry.test.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/test/HttpClientRetry.test.ts)
- [`HospitalGovernanceApi.test.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/test/HospitalGovernanceApi.test.ts)
- [`HolidayService.test.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/test/HolidayService.test.ts)
- [`ImageUploadPipeline.test.ts`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/test/ImageUploadPipeline.test.ts)
- [`MobileWorkerApi.test.tsx`](/Users/nitin.dunday/Desktop/Github/Homo_project/frontend/src/test/MobileWorkerApi.test.tsx)

The test run produced React `act(...)` warnings and existing provider-context warnings, but no test failures.

Browser and visual verification:

- A local browser reached `http://127.0.0.1:5173` and rendered the page shell successfully.
- The live check showed `/api/geo/detect` and `/api/v1/hospitals?active_only=true` returning 502 while the backend was unavailable.
- The resulting screenshot shows that API outage handling needs a less disruptive product-level error state.

Backend verification attempt:

- `./test/run_tests.sh` ran 57 discovered tests, but 22 modules failed to load.
- The environment uses Python 3.9 and lacks `aiofiles`, while several backend modules use newer type syntax/dependencies.
- Import errors prevented this runner from establishing a reliable backend pass/fail baseline.
- Config and independent utility tests that could load passed, including weak-JWT/production-config and invoice/payment utility tests.

Because backend execution was blocked by the environment, backend findings in this document are marked only when supported by direct source paths or focused tests. General architecture risks are kept separate from confirmed exploits.

## Recommended Remediation Sequence

1. **Partial:** Runtime HTTP mock switching removed; comprehensive real-mode fail-closed coverage remains open.
2. Move provider keys and all clinical/provider API calls to a server-side secret-managed boundary.
3. **Partial:** Selected tenant checks and doctor-update assignment protections are in place; verified server tenant context and row-level repository authorization remain open.
4. Replace browser/disk clinical state with PostgreSQL transactions and tenant-scoped repositories.
5. Move passcodes and audit logs to server-enforced IAM and append-only audit infrastructure.
6. Make reducers pure and consolidate state synchronization behind domain repositories/query cache.
7. Remove hardcoded credentials, URLs, and fallback demo data from production configuration.
8. Split large services/routes and eliminate compatibility facades after usage is measured and retired.
