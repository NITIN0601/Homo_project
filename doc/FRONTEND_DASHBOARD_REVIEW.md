# Frontend Dashboard Review — Super Admin, Admin, Patient

**Reviewed:** 2026-11-30
**Reviewer lens:** Senior Staff Engineer (frontend architecture, wiring, system usage, performance, code quality, features)
**Scope:** `frontend/src` (≈51.4k lines TS/TSX, 7 domains), the three role-based surfaces, and the frontend→backend contract (`backend/routes`, `backend/main.py`)
**Method:** Four parallel review agents (Super Admin, Admin, Patient, cross-cutting platform), followed by direct verification of every P0/P1 finding against source, a production build, bundle inspection and a scripted frontend↔backend endpoint reconciliation.

This is a source-level and build-level review. It is **not** a browser E2E certification, a penetration test, or a production-readiness sign-off. Companion documents: [Frontend architecture review](FRONTEND_ARCHITECTURE_REVIEW.md), [Wiring and data flow](WIRING_AND_DATA_FLOW.md), [Staff engineering code review](../STAFF_ENGINEERING_CODE_REVIEW.md).

---

## 1. Executive summary

| | |
|---|---|
| **Verdict** | Well-organized domain SPA with green typecheck/tests/arch-check and a mostly correct API contract, but **not shippable to real tenants** until two P0 issues are fixed and the "local-success" mutation pattern is removed from the admin and billing paths. |
| **Strongest areas** | Domain folder structure, lazy-loaded routes, a single typed transport (`coreFetch`) with auth/tenant/request-id headers, 67 of 70 frontend endpoints matching real backend routes, explicit demo/real-mode gating in many flows, and 371 passing tests. |
| **Weakest areas** | (1) Demo credentials ship in the production bundle and match backend seed passwords. (2) Billing/payment state changes use raw `fetch` with no auth, fire-and-forget, so they silently fail while the UI shows success. (3) Admin god-components with local-only "success" mutations. (4) Privilege-shaped UI derived from URL. (5) Admin route downloads 420 KB of `xlsx` eagerly. |

### Top 10 actions (in priority order)

| # | Action | Findings |
|---|---|---|
| 1 | Remove `DEMO_CREDENTIALS`/`MOCK_ACCOUNTS` from production bundles (compile-time flag) **and** stop the backend seeding `Admin@12345`/`Patient@12345` outside dev. Rotate any environment that booted with seeds. | X-1 |
| 2 | Replace the six raw `fetch` calls in `AppContext` (invoices, visit summaries) with the service layer: authenticated, awaited, failure-visible, no optimistic "paid". | X-2, AD-1, PT-5 |
| 3 | Fix the patient payment contract: patients call `PUT /consultation-invoices/{id}`, which requires `billing.manage`. Add a patient-scoped "submit payment proof" endpoint. | X-3 |
| 4 | Derive `isAdmin` / `isSuperAdmin` layout flags from the authenticated role only; validate `?page=` / `?tab=` against an allowlist; unknown paths go to 404. | X-4, X-5, X-6 |
| 5 | Remove PHI from `localStorage` (`ehr_visit_summaries`, invoices, appointments) and clear all patient-scoped state on identity change. | X-7, PT-4 |
| 6 | Admin: make prescription upload, clinical media, PO dispatch and UTR reconciliation API-first, or label them as simulations in every mode. | AD-2…AD-5 |
| 7 | Break `xlsx` out of the admin entry graph (dynamic `import("xlsx")` inside the handler); reduce the initial `validation-vendor` cost. | X-12, X-13 |
| 8 | Enforce cookie consent: default analytics **off** and gate telemetry on the stored choice. | PT-7 |
| 9 | Split `AdminDashboard` (561 lines), `OverviewTab` (718), `SuperAdminDashboard` (508), `AppContext` (644) into domain hooks and per-tab hosts. | AD-8, SA-9, X-9 |
| 10 | Delete or adopt `routes.config.ts` as the single route table and generate the parser, titles and nav from it. | X-5 |

### Dashboard scorecard (1 = poor, 5 = strong)

| Dimension | Super Admin | Admin | Patient | Shared platform |
|---|:-:|:-:|:-:|:-:|
| Feature completeness | 3 | 3 | 3 | — |
| Wiring correctness (real API, honest UX) | 4 | 2 | 2 | 3 |
| Security/privacy posture in UI | 3 | 3 | 2 | 2 |
| Architecture / maintainability | 3 | 2 | 3 | 3 |
| Performance | 4 | 2 | 3 | 3 |
| UX / accessibility | 3 | 2 | 3 | 3 |
| Test coverage of the surface | 2 | 2 | 3 | 3 |

---

## 2. Validation evidence (2026-11-30, local)

| Check | Command | Result |
|---|---|---|
| Typecheck | `npm --prefix frontend run typecheck` | ✅ pass |
| Architecture boundaries | `npm --prefix frontend run check:arch` | ✅ pass (selected patterns only; not a resolved module graph) |
| Unit/integration tests | `npx vitest run` | ✅ 72 files, **371 passed**, 3 skipped (9.4 s) |
| Lint | `npm --prefix frontend run lint` | ⚠️ **83 warnings**, 0 errors — 30 `set-state-in-effect`, 20 `only-export-components`, 11 `react(globals)`, 5 `exhaustive-deps`, 4 `react(purity)` (`Date.now`/`Math.random` in render), 1 `react(refs)` in `shared/ui/Modal.tsx:65` |
| Production build | `vite build` (default/production mode) | ✅ 535 modules, 402 ms |
| Endpoint reconciliation | scripted scan of `domains/*/api`, `core`, `app` vs FastAPI decorators | 70 distinct frontend endpoints → 67 match. Unregistered: `POST /audit-trail`. `/version.json` is a static asset. |

### Production bundle profile

| Asset | Raw | Gzip | Loaded |
|---|---:|---:|---|
| `xlsx-vendor` | 419 KB | 140 KB | **Statically by the admin route** (via the shared `UtrReconciliationModal` chunk) |
| `validation-vendor` (libphonenumber + validator) | 245 KB | 69 KB | **Initial page** (preloaded in `index.html`) |
| `react-vendor` | 219 KB | 68 KB | Initial |
| `index` (entry) | 177 KB | 46 KB | Initial |
| `AdminDashboard` | 168 KB | 42 KB | Admin route |
| `UtrReconciliationModal` (shared chunk) | 76 KB | 18 KB | Admin route |
| `SuperAdminDashboard` | 71 KB | 16 KB | Super Admin route |
| `store` | 62 KB | 18 KB | Initial |
| CSS | 137 KB | 20 KB | Initial |
| **Initial HTML-referenced JS (12 files)** | **803 KB** | **236 KB** | Every visitor, including patients |
| **Admin first open (additional)** | ≈ 663 KB | ≈ 200 KB | `AdminDashboard` + shared modal chunk + `xlsx` |

---

## 3. System architecture as built

```mermaid
flowchart TD
  subgraph Shell["App shell (app/App.tsx)"]
    UN[UpdateNotice] --> AP[AppProviders]
    AP --> APG[AssignedPartnerGate]
    APG --> SH[AppShell: NavBar / BottomNav / Footer / Chatbot / Cart / Orders / Tracking / Consent / IdleTimeout]
    SH --> R[AppRouter switch on activePage]
  end
  R -->|home, about, appointments, visit-summary, order-medicine, cart| PAT[Patient surfaces]
  R -->|admin-dashboard + role staff| SW[StaffWorkspace]
  R -->|admin-dashboard + ProtectedRoute admin| AD[AdminDashboard → 9 tabs + AdminModalOrchestrator]
  R -->|super-admin-dashboard + ProtectedRoute super_admin| SA[SuperAdminDashboard]
  R -->|mobile-worker — no guard| MW[MobileWorkerPage]

  subgraph State["app/store"]
    AC[AppContext facade 644 LOC] --> CTX[Auth / Navigation / Cart / Scheduling / Clinical contexts]
    AC --> LS[(localStorage / sessionStorage)]
    AC -. raw fetch, no auth .-> BE
  end
  PAT & AD & SA & SW --> AC
  PAT & AD & SA & SW --> SVC[domains/*/api services]
  SVC --> FAC[app/api/apiServiceFacade] --> HC[core/api/client/httpClient coreFetch]
  HC -->|Bearer + X-Tenant-ID + X-Request-ID| BE[(FastAPI /api/v1)]
```

### How a role reaches its dashboard

| Role | URL(s) recognized by `routeParser.ts` | Guard | Layout decisions |
|---|---|---|---|
| Super Admin | `/super-admin`, `/super-admin/dashboard`, `/platform` | `ProtectedRoute requiredRole="super_admin"` | `App.tsx:28` `isSuperAdmin = role==='super_admin' \|\| activePage==='super-admin-dashboard'` |
| Admin | `/admin`, `/admin/<tab>`, `/dashboard`, `/patients`, `/inventory`, … | `ProtectedRoute requiredRole="admin"` (staff → `StaffWorkspace`) | `App.tsx:29` same URL-or-role pattern |
| Patient | `/`, `/appointments`, `/visit-summary[/records\|/payments]`, `/medical-records`, `/billing`, `/order-medicine`, `/cart` | **None at router level**; `VisitSummaryPage` checks sign-in itself | Default shell; chatbot shown |
| Field worker | `/mobile-worker` | **None** | Default shell |

---

## 4. Cross-cutting findings (affect all three dashboards)

| ID | Sev | Category | Finding | Evidence | Recommendation |
|---|---|---|---|---|---|
| **X-1** | **P0** | Security | **Demo credentials ship in the production bundle and match backend seed passwords.** `DEMO_CREDENTIALS` (comment says *"DEV only — never ship to production"*) is present in the production `config-*.js`/`index-*.js` chunks: `admin@agastyahomoeo.com`, `john@…`, `priya@…`, password `Admin@12345`. `USE_MOCK_DATA` is computed by a runtime function (`resolveMockDataMode`), so the bundler cannot dead-code-eliminate demo branches. The backend seeds `admin@{HOSPITAL_DOMAIN}`, `superadmin@{HOSPITAL_DOMAIN}` (role `super_admin`) and `HOSPITAL_ADMIN_EMAIL` with the same `Admin@12345` whenever `hospital_accounts.json` is absent. Mock order fixtures with names/addresses also ship. | `frontend/src/core/config/app.ts:52-58`; `frontend/src/core/config/env.ts:6-22`; `backend/services/auth_service.py:85-115`; build output `assets/config-*.js` | Move demo data under `src/mocks` imported only via `import.meta.env.MODE === 'demo'` compile-time constants (Vite `define`), add a CI check that greps `dist/` for known demo emails/passwords, gate backend seeding behind an explicit dev flag, and force password change on first login. Rotate any environment that booted with seeds. |
| **X-2** | **P0** | Wiring / data integrity | **Billing and visit-summary mutations use raw `fetch` with no auth/tenant headers, fire-and-forget, errors swallowed, state updated optimistically.** Backend `PUT /consultation-invoices/{id}` requires `billing.manage`; the backend authenticates via `Authorization` header only, so these requests return 401 while the UI shows *Paid*/*Processing*. They also ignore `VITE_BACKEND_URL` and break on a separate API origin. Affected callers: admin payment confirmation (×2 in tabs), UTR reconciliation, patient payment submission. | `frontend/src/app/store/AppContext.tsx:214-224` (visit summary), `:373-440` (5 invoice mutations, each `.catch(() => {})`); `backend/routes/billing.py:133-137`; callers `app/admin/AdminDashboard.tsx:358,368,529`, `domains/billing-finance/modals/PayConsultationModal.tsx:75` | Route through `billingService` / `apiFetch`; `await` before dispatching; show a pending state; roll back/refetch on failure; send idempotency keys for payment transitions. |
| **X-3** | P1 | Contract | **Patient payment submission targets an admin-only endpoint.** `submitConsultationPayment` (patient modal) sends `PUT /consultation-invoices/{id}` `{status:"processing"…}`, but the route requires `billing.manage`. Even with auth fixed, patients will receive 403. | `domains/billing-finance/modals/PayConsultationModal.tsx:28,75`; `app/store/AppContext.tsx:373-388`; `backend/routes/billing.py:137` | Add a patient-scoped endpoint (e.g. `POST /consultation-invoices/{id}/payment-proof`) that checks invoice ownership; never let the client set `status: paid`. |
| **X-4** | P1 | Authorization (UI) | **Privilege-shaped layout is derived from the URL.** `isSuperAdmin`/`isAdmin` are true when `activePage` is the dashboard, regardless of role, across `App.tsx`, `NavBar`, `BottomNav`, `PageFooter`, `DemoHeaderBanner`. An anonymous user at `/super-admin` gets the super-admin chrome and hidden chatbot before `ProtectedRoute` denies content. Not a data leak by itself, but it creates two sources of truth for privilege. | `app/App.tsx:28-30`; `app/layout/NavBar.tsx:29-31`; `app/layout/BottomNav.tsx:18,34`; `app/layout/PageFooter.tsx:39,59,68` | Introduce a `useCapabilities()` hook derived from the server-confirmed session; layout reads capabilities only. |
| **X-5** | P1 | Routing | **Two divergent route tables; `routes.config.ts` is dead.** `APP_ROUTES` is only re-exported (`router/index.ts:2`) and never consumed. Its paths disagree with the real parser: `/superadmin` vs `/super-admin`, `/privacy` vs `/privacy-policy`, `/medical-records`. Its `requiredRole`/`isProtected` metadata is not enforced anywhere. `ROUTE_TITLE_MAP` is a third partial list. | `app/router/routes.config.ts:3-17`; `app/router/routeParser.ts:9-34,47-108`; `app/router/AppRouter.tsx` | Make one typed route table (path, aliases, page, tab, title, required capability) drive parser, `document.title`, nav and guards. |
| **X-6** | P1 | Routing | **`?page=` and `?tab=` are cast to `Page`/`AdminTab` without validation; unknown paths fall back to Home instead of 404.** The `404` branch in `AppRouter` is unreachable by URL. | `app/router/routeParser.ts:39-47,110` | Allowlist both params; unknown → `404`. Add tests for deep links, invalid params and back/forward. |
| **X-7** | P1 | Privacy | **PHI persisted in `localStorage`.** Visit summaries (`ehr_visit_summaries`, plus legacy `agastya_visit_summaries`), invoices, appointments and blocked dates are written by reducer actions. LLM-key keys (`ehr_llm_key_*`) are still referenced. | `app/store/appReducer.ts` (persist on `ADD_VISIT_SUMMARY` etc.); `app/store/appInitialState.ts`; `core/config/app.ts:46-49` | Server state only for clinical data in real mode; if offline support is needed, use scoped, encrypted, TTL'd storage cleared on logout/identity change. |
| X-8 | P1 | Resilience | **Shared transport has no request timeout and no response validation.** `coreFetch` retries GETs on network/5xx but a hung request hangs the UI indefinitely; JSON is returned as `T` unchecked. | `core/api/client/httpClient.ts:39-100` | Default `AbortSignal.timeout()` merged with caller signals; schema-validate critical DTOs (auth session, tenant config, invoices). |
| X-9 | P2 | Architecture | **`AppContext` is a 644-line compatibility facade** that owns reducer, persistence, raw network, tenant switching and memoized slice values. Slice contexts exist (`useAuth`, `useNavigation`, `useClinical`, …), but writes still funnel through one provider, so every reducer change re-creates the provider value set. | `app/store/AppContext.tsx:159-460` | Move each slice's state and effects into its own provider/hook. Keep `AppContext` only as a deprecated adapter, then delete it. |
| X-10 | P2 | Observability | **`POST /audit-trail` has no backend route**; client audit entries are silently dropped (caught). Telemetry posts directly to `/api/v1/telemetry/report`, bypassing the configured base URL. | `core/observability/auditClient.ts:64-72`; `core/observability/telemetry.ts:171` | Register the route or remove the client audit call; don't market client audit as an audit trail. Use `apiFetch` for telemetry. |
| X-11 | P2 | Config | `VOICESTUDIO_URL` defaults to `http://127.0.0.1:3900` even in production; `voiceStudio.ts` issues a raw `fetch` health check to it. | `core/config/env.ts:27`; `domains/clinical-ehr/api/voiceStudio.ts:110` | Require explicit config in production; disable the feature otherwise. |
| X-12 | P2 | Performance | **Admin route eagerly downloads `xlsx` (419 KB / 140 KB gz).** `ExcelSyncModal` uses `import * as XLSX from "xlsx"`; chunking places it in a shared chunk with `UtrReconciliationModal`, which `AdminModalOrchestrator` imports statically, so `AdminDashboard → UtrReconciliationModal chunk → xlsx-vendor`. `xlsx@0.18.5` is also the abandoned npm release with published advisories (prototype pollution, ReDoS). | `domains/dispensary-pharmacy/modals/ExcelSyncModal.tsx:4`; `app/admin/AdminModalOrchestrator.tsx:21`; build graph | `const XLSX = await import("xlsx")` inside the parse/export handler. Move to the SheetJS CDN build (≥0.20) or `exceljs`/CSV. |
| X-13 | P2 | Performance | **Every visitor downloads 803 KB (236 KB gz) of JS**, including `validation-vendor` (245 KB: full `libphonenumber-js` metadata + `validator`) and eagerly imported shell overlays (Chatbot 760 LOC, CartDrawer, Orders/Tracking modals, Cookie banner, IdleTimeout). | `index.html` preload list; `app/App.tsx:11-20` | Use `libphonenumber-js/min` or `/mobile` metadata; import `validator` per function; `React.lazy` the overlays and mount on first open. Target < 150 KB gz initial JS. |
| X-14 | P2 | Code health | 83 lint warnings, including render-time impurity (`Date.now`/`Math.random` in `AppointmentBookingModal.tsx:89-90`, `TeamManagementTab.tsx:171`, `useIdleTimer.ts:18`), a ref read during render in the shared `Modal.tsx:65`, `setState` in `componentDidUpdate` (`ProtectedRoute.tsx:48`), and 30 synchronous `setState` in effects. 38 `any` usages in non-test code. | `npm run lint` output | Fix the purity/ref warnings (they cause StrictMode/concurrent bugs); make lint fail CI on new warnings. |
| X-15 | P2 | Testing | 371 tests are green, but there is no browser E2E for any dashboard, no route-table/deep-link tests, and no test that the production bundle excludes demo data. `check:arch` is pattern-based. | `src/test`, `src/tests` | Add Playwright smoke per role (login → each tab → one mutation with a mocked 401/500). Add a `dist` content check. |
| X-16 | P3 | Code health | `vite.config.ts` declares both `/api` and `/api/v1` proxies (redundant) and an alias `@pages` pointing to a non-existent `src/pages`. `dev:both` runs two Vite servers on different ports to simulate roles, which encourages port-based role assumptions (see `DemoHeaderBanner`). | `frontend/vite.config.ts:31-52`; `app/layout/DemoHeaderBanner.tsx:39,63` | Clean up; role should never depend on port. |

### Frontend ↔ backend endpoint reconciliation

Scripted scan of literal paths in `fetch`/`apiFetch`/`serverFetch` calls compared with FastAPI decorators, mounted at `/api/v1`. Unversioned `/api/*` paths are aliased by middleware in `backend/main.py:309-320`.

| Status | Count | Notes |
|---|---:|---|
| Route exists, method matches | 67 | Auth (11), team (6), scheduling (12), clinical (8), billing (4), dispensary (5), hospital/platform (8), feedback (4), comms (3), reviews, currency, telemetry, upload hash |
| **Missing backend route** | 1 | `POST /audit-trail` (`core/observability/auditClient.ts:67`) |
| Static asset | 1 | `GET /version.json` (update notifier) |
| **Bypass shared transport** | 9 call sites | `AppContext.tsx` ×6 (no auth, see X-2), `telemetry.ts:171`, `voiceStudio.ts:110`, `versionMonitor.ts:20` (static; acceptable) |
| Path params not encoded | several | `hospitalService.ts:88-96`, `dispensaryService.ts:12,39,44`, `clinicalService.ts:10,43` interpolate raw IDs |

Contract correctness is better than in earlier reviews. The remaining defects are **who** calls (raw vs. transport), **with which permission** (X-3), and **what the UI does on failure**.

---

## 5. Super Admin dashboard (platform controller)

**Entry:** `domains/tenant-governance/pages/SuperAdminDashboard.tsx` (508 LOC) via `/super-admin` and `/platform`, guarded by `ProtectedRoute requiredRole="super_admin"`.
**Shape:** one scrolling console. It has no tabs: a status header, stats, a subscriptions placeholder, the partner roster (`HospitalCard` grid) and six modals.

### 5.1 Feature inventory

| Feature | Location | Wiring | Notes |
|---|---|---|---|
| Platform mode status | `SuperAdminDashboard.tsx:50-59,402-408` | ✅ `GET /config/status` | Any error becomes "unknown"; no cause or retry |
| Platform stats | `:354-365,409` | Local derivation | Counts from loaded roster; fallback email `superadmin@platform.ehr` |
| Partner subscriptions & usage | `:411-414` | ⛔ Placeholder | Explicitly unavailable |
| Partner roster | `:77-98,417-450` | ✅ `GET /hospitals?active_only=true` / mock registry | Uses the **public** projection; **inactive partners never appear** (no reactivate path) |
| Onboard hospital | `:269-349,389-397` | ✅ `POST /super-admin/onboard-hospital` / mock | Success dialog implies provisioning that isn't done |
| Manage features | `HospitalCard.tsx:60-71,211-220`; `:148-162` | ✅ `GET /hospitals/{id}`, `PUT /super-admin/hospitals/{id}/features` | |
| Update hospital | `:195-217` | ✅ `PUT /super-admin/hospitals/{id}` | No local try/catch |
| Update / create doctor | `:219-267` | ✅ `PUT …/doctors/{doctorId}`, `POST /doctors` | Create reloads hospital |
| Deactivate hospital | `:102-128` | ✅ `DELETE /super-admin/hospitals/{id}?permanent=` | `window.confirm` |
| Switch tenant / "Patient View" / "Doctor View" | `HospitalCard.tsx:194-245`; `:130-145` | Local state + navigation | Labels imply impersonation; actually tenant switch only |

### 5.2 Findings

| ID | Sev | Category | Finding | Evidence | Recommendation |
|---|---|---|---|---|---|
| SA-1 | P1 | Feature gap | The roster loads from the public `GET /hospitals?active_only=true` endpoint. Deactivated partners disappear from the only console that could restore them, and admin-only fields are unavailable because the response is the `_public_hospital` projection. | `domains/tenant-governance/api/hospitalService.ts:83`; `backend/routes/hospital.py:613-617` | Add an authenticated `GET /super-admin/hospitals` (all states, full admin DTO) and a reactivate action. |
| SA-2 | P1 | Authorization (UI) | Super-admin chrome is rendered for any visitor on `/super-admin` (see X-4). In mock mode the deny screen offers one-click super-admin login. | `app/App.tsx:28`; `app/layout/NavBar.tsx:29`; `domains/iam-auth/components/ProtectedRoute.tsx:131-141` | Capability-derived layout; mock shortcuts compiled out of non-demo builds (X-1). |
| SA-3 | P2 | False-success UX | Onboarding reports "profile saved" and shows a success dialog that reads as completed provisioning, while deployment/invite delivery are separate and not confirmed. | `SuperAdminDashboard.tsx:269-349,498-503` | Show a checklist: profile ✅, admin invite (sent/failed), domain/deployment (pending). |
| SA-4 | P2 | Error handling | Hospital and doctor update handlers have no local error handling, unlike features and delete. Status errors collapse to "unknown". | `:195-267` vs `:102-128,148-162`; `:50-59` | One mutation wrapper (`useMutation`-style) with pending/error/retry for all six operations. |
| SA-5 | P2 | Data consistency | Server roster rows are pushed into a module-level tenant registry (`registerHospitalTenant`). `ThemeProvider.setTenantId` only accepts registered IDs, and `previewTenantId` duplicates the global selected tenant, so the two can diverge after navigation or reload. | `:36-47,77-89,130-145`; `core/tenancy/branding/ThemeProvider.tsx:123-141` | A server-backed tenant directory query is the single source; preview state is derived. |
| SA-6 | P2 | Type safety | `hospitalService` accepts `Record<string, unknown>` payloads and casts responses to `HospitalTenantConfig`. snake_case/camelCase normalization is implicit. | `hospitalService.ts:24-58,82-86` | Typed request/response DTOs with runtime validation at the boundary. |
| SA-7 | P2 | Correctness | Hospital and doctor IDs are interpolated into paths without `encodeURIComponent` (unlike `getHospital`). | `hospitalService.ts:38-58,88-96` | Encode all path params; add a lint rule or helper. |
| SA-8 | P2 | UX | Roster grid renders alongside a load error (empty grid + error). There is no skeleton, manual refresh or retry. | `:77-98,431-450` | Gate on query state; add refresh. |
| SA-9 | P2 | Architecture | 508-line component owns loading, six mutations, payload building, stats, tenant preview and all modal orchestration. | `:26-503` | `useTenantDirectory()` + `useTenantMutations()` hooks; `RosterGrid`, `PlatformHeader`, `TenantModals` components. |
| SA-10 | P2 | Performance | `HospitalCard` rebuilds feature definitions and scans them twice per render. The grid has no pagination or virtualization. Fine at around 10 tenants, but a problem at around 500. | `HospitalCard.tsx:29-37`; `:437-450` | Hoist constants; `React.memo` the card; paginate server-side. |
| SA-11 | P2 | Security (backend-adjacent) | `GET /hospitals`, `/hospitals/{id}`, `/hospitals/{id}/doctors`, `/doctors` are unauthenticated. They return a public projection, but allow tenant and doctor enumeration. | `backend/routes/hospital.py:613-660` | Confirm intended public fields; rate-limit; consider requiring tenant context. |
| SA-12 | P3 | UX/a11y | Deactivation uses `window.confirm`. Six modals mount simultaneously; focus restore/escape across all of them has not been verified. | `:107-110,456-503` | Shared accessible `ConfirmDialog`; keyboard test. |
| SA-13 | P3 | Naming | "Patient View" / "Doctor View" suggest impersonation, but these actions only switch tenant and navigate. | `HospitalCard.tsx:232-245` | Rename to "Preview patient site" / "Open clinic console"; show the active identity banner. |
| SA-14 | P3 | Hardcoded | Fallback identity `superadmin@platform.ehr` looks like a real account. | `:354-365,380-385` | Show "Unknown account". |
| SA-15 | P3 | Dead feature | Subscriptions/usage panel is display-only. | `:411-414` | Hide behind a feature flag until a data source exists. |

---

## 6. Admin dashboard (clinic admin / doctor, plus staff)

**Entry:** `app/admin/AdminDashboard.tsx` (561 LOC) via `/admin/*`. Staff are routed to `StaffWorkspace` (read-only inventory).
**Tabs (9):** dashboard (`OverviewTab`, 718 LOC), appointments, patients, inventory, dispatches, calendar, billing, customization, team; plus `AdminModalOrchestrator` (≈14 modals, including the AI Voice Studio).

### 6.1 Feature inventory

| Tab / Feature | Location | Wiring | Notes |
|---|---|---|---|
| Overview KPIs, low-stock, consult shortcuts, to-dos | `app/admin/OverviewTab.tsx:129-701` | Mixed | To-dos are component state only; shortcuts default to `usr-001` |
| Appointments: filter, assign doctor, book, cancel, Rx upload | `domains/scheduling/pages/AppointmentsTab.tsx:37-337` | ✅ `/appointments*`, `/book-appointment` | Assign doctor uses API; other changes go through scheduling callbacks |
| Patients: search, chart, invoices, media | `domains/clinical-ehr/pages/PatientRecordsTab.tsx:110-587` | Mixed | Patient list is aggregated client-side from mock accounts + visit summaries + appointments (`AdminDashboard.tsx:153-184`) |
| Inventory: stock, Excel sync, PO | `domains/dispensary-pharmacy/pages/DispensaryInventoryTab.tsx` | Read ✅ (`/hospitals/{id}/inventory`); writes mock-only | Live mode is read-only |
| Dispatches: inspect, simulate scan, mark delivered | `AdminDashboard.tsx:367-375,488-503` | ⛔ Local only | No logistics write |
| Calendar: block/unblock/notice | `AdminDashboard.tsx:377-385` | ✅ `/blocked-dates*` | |
| Billing: filter, reconcile UTR, status, post fee | `domains/billing-finance/pages/BillingTab.tsx` | ⚠️ Create via service; **status/confirm via raw unauthenticated fetch (X-2)** | |
| Customization: hospital, doctors, features, passcodes, audit, feedback | `domains/tenant-governance/pages/CustomizationTab.tsx` | Mixed | Passcodes/audit log in `localStorage` |
| Team: roles, permissions, members, invitations | `app/admin/TeamManagementTab.tsx` | ✅ `/team/*`, `/auth/invite` | Cleanest tab |
| Voice Studio / AI governance | `domains/clinical-ehr/components/voice/*`; `app/admin/AIGovernance.tsx` | Demo-sample in mock; server path not implemented | Lazy-loaded |
| Staff workspace | `app/admin/StaffWorkspace.tsx:9-86` | ✅ partner inventory read | Checks `inventory.read` + tenant |

### 6.2 Findings

| ID | Sev | Category | Finding | Evidence | Recommendation |
|---|---|---|---|---|---|
| AD-1 | **P0** | Data integrity | **UTR reconciliation and payment confirmation mark invoices paid locally, then persist via unauthenticated fire-and-forget fetch (X-2).** The admin sees "Paid", the server still says unpaid, and the patient's view diverges after reload. | `app/admin/AdminDashboard.tsx:358,368,528-544`; `app/store/AppContext.tsx:390-400` | API-first: `await billingService.update(...)`, then dispatch; failure keeps the modal open with an error. |
| AD-2 | P1 | Data integrity | Prescription upload adds a visit and attachment to local state and shows success. Nothing is persisted. | `AdminDashboard.tsx:465-488` | Persist through clinical API (multipart); success only on server ack. |
| AD-3 | P1 | Data integrity | Clinical media upload updates `patientMedia` component state only, then reports success. It is lost on reload. | `AdminDashboard.tsx:145-146,508-517` | Same as AD-2; load media from the API. |
| AD-4 | P1 | Data integrity | PO dispatch / "mark delivered" / "simulate scan" mutate local orders and announce "dispatched". | `AdminDashboard.tsx:488-503` | Label as simulation in every mode, or wire to a dispatch API. |
| AD-5 | P1 | Data integrity | Prescribing mutates the shared medicine catalogue object in place, then appends a visit summary. In real mode `addVisitSummary` throws. | `AdminDashboard.tsx:445-460`; `AppContext.tsx:214-218` | Typed `prescribe()` domain command persisted atomically; never mutate shared catalogue objects. |
| AD-6 | P1 | Authorization (UI) | `?tab=` is not validated, and tabs are not capability-gated in the UI, so an admin without `billing.read` still sees Billing. Staff are separated by role only. | `app/router/routeParser.ts:43-46`; `app/router/AppRouter.tsx:52-61` | Role→capability map drives tab list, nav and direct links. |
| AD-7 | P1 | Demo isolation | Fixed patient `usr-001` is the default target for Rx upload and dashboard shortcuts. In live tenants it doesn't exist, or it is the wrong patient. | `app/admin/useAdminModals.ts:9,20-24`; `OverviewTab.tsx:673-674`; `AdminDashboard.tsx:220-225` | Require explicit patient selection; empty-state when none. |
| AD-8 | P2 | Architecture | `AdminDashboard` owns auth/tenant setup, patient aggregation, inventory, to-dos, notifications, doctor roster, all tab composition and ≈20 modal callbacks; `AdminModalOrchestrator` has a ~50-prop contract spanning five domains. | `AdminDashboard.tsx:37-556`; `AdminModalOrchestrator.tsx:24-77` | Per-tab containers that own their data; domain-level modal hosts; a typed command bus or per-domain hooks instead of prop plumbing. |
| AD-9 | P2 | Architecture | `OverviewTab` (718 LOC) mixes KPI, low-stock, appointment and to-do panels with local state and many callbacks. | `OverviewTab.tsx:8-701` | Split into panels with their own selectors. |
| AD-10 | P2 | Performance | Admin first open pulls ≈200 KB gz, including all of `xlsx` (X-12). The admin chunk also statically depends on the patient `CartPage` chunk (cross-domain coupling). | build graph `AdminDashboard-*.js` imports | Lazy `xlsx`; break the `CartPage` dependency. |
| AD-11 | P2 | Performance | `PatientRecordsTab` filters medicines, media and invoices per patient row on every render (O(patients × records)). | `PatientRecordsTab.tsx:151-155` | Pre-index by patient ID with `useMemo`; paginate server-side. |
| AD-12 | P2 | Lifecycle | Success toasts use independent `setTimeout` without cleanup; stale timers clear newer messages and fire after unmount. | `AdminDashboard.tsx:118-121,430,486,516` | Central toast store with cancellation. |
| AD-13 | P2 | UX | Mutations lack consistent pending/disabled state, which allows double submission. | `AdminDashboard.tsx:419-517` | Shared mutation hook; disable while pending; idempotency keys. |
| AD-14 | P2 | Type safety | `as any` for attachment fields and to-do select values. | `AdminDashboard.tsx:477`; `OverviewTab.tsx:642-654` | Explicit types; parse select values against enums. |
| AD-15 | P2 | Security | Customization passcodes and audit log are stored in `localStorage`, editable from devtools and not an audit record. | `CustomizationTab.tsx` (passcode/audit sections) | Server-side only, or remove. |
| AD-16 | P2 | a11y | Patient accordion header is a clickable `div`; search input has no label. | `PatientRecordsTab.tsx:110-118,157-160` | `<button aria-expanded>`; `aria-label`. |
| AD-17 | P2 | UX | Billing and customization overflow on narrow screens (earlier viewport run); tables have no mobile card fallback, unlike `StaffWorkspace`. | `BillingTab.tsx:288-340`; prior run in [architecture review](FRONTEND_ARCHITECTURE_REVIEW.md) | Reuse the `StaffWorkspace` card/table pattern. |
| AD-18 | P3 | Persistence | Doctor to-dos reset on reload. | `AdminDashboard.tsx:186,260-273` | Persist per user/tenant or label as session notes. |
| AD-19 | P3 | UX | "Expand all" applies to all patients while the list is paginated. | `AdminDashboard.tsx:319-324` | Scope to the visible page. |

---

## 7. Patient portal

**Surfaces:** Home, About, Google Reviews, Appointments/booking (`AppointmentsPage`, 643 LOC + scheduling engine), Medical records & invoices (`VisitSummaryPage`, 373 LOC), Pharmacy/cart (feature-flagged), Pay consultation, Chatbot (760 LOC), Cookie consent, Auth (login/register/OTP/Google/MFA), Join clinic, Idle timeout.

### 7.1 Feature inventory

| Feature | Location | Wiring | Notes |
|---|---|---|---|
| Booking | `domains/scheduling/pages/AppointmentsPage.tsx`; `api/schedulingService.ts:56-113` | ✅ `/book-appointment`, `/scheduling/availability`, booking policies; demo adapter | Shared UI across demo and live |
| Reschedule / cancel (patient) | — | ⛔ Not present | Only admin can change status |
| Medical records | `domains/clinical-ehr/pages/VisitSummaryPage.tsx` | ✅ `GET /visit-summaries` (lifecycle sync) | Page-level sign-in check; no router guard |
| Invoices | `billing-finance/api/billingService.ts` | ✅ list; ⚠️ fallback reads unguarded `localStorage` | |
| Pay consultation | `billing-finance/modals/PayConsultationModal.tsx` | ⛔ Real gateway unavailable; ⚠️ proof submission broken (X-2, X-3) | Demo returns `success: true` |
| Pharmacy / orders / tracking | `dispensary-pharmacy/*` | ✅ `/orders/create`, `/logistics/track/{id}`, but `ENABLE_CART=false` | Shell still imports it eagerly |
| Chatbot | `patient-engagement/components/ChatbotWidget.tsx` | Local scripted | No LLM egress observed |
| Google reviews | `GoogleReviewsPage.tsx` | ✅ `/hospitals/{id}/google-reviews` | Demo reviews labelled fictional |
| Feedback | `PatientFeedbackTab.tsx` | ✅ `/feedback`; demo writes locally and says so | |
| Cookie consent | `CookieConsentBanner.tsx` | `localStorage` only | **Not read by anything else** |
| Profile edit | `VisitSummaryPage.tsx` | Clinical context only | Not persisted to backend |

### 7.2 Findings

| ID | Sev | Category | Finding | Evidence | Recommendation |
|---|---|---|---|---|---|
| PT-1 | P1 | Wiring | Patient payment proof submission never reaches the server (no auth header, X-2), and would be rejected anyway (`billing.manage`, X-3). The invoice shows "processing" locally. | `PayConsultationModal.tsx:55-106`; `AppContext.tsx:373-388` | Patient-scoped endpoint + service call + visible failure. |
| PT-2 | P1 | Privacy | Patient A→logout→patient B: visit summaries, invoices and appointments live in shared context and `localStorage`; there is no verified identity-change purge. | `app/store/AppContext.tsx:452-456`; `appReducer.ts` persistence; `VisitSummaryPage.tsx:22-31` | Purge on `LOGOUT` and on `authUser.id` change; add a regression test. |
| PT-3 | P1 | Privacy | `OrdersModal`: a **guest** sees the entire in-memory order list (customer names, emails, addresses in mock fixtures), and **any admin** sees all orders in a patient-facing modal. Filtering is client-side by email. | `domains/dispensary-pharmacy/modals/OrdersModal.tsx:10-13` | Server-scoped `GET /orders/mine`; guests see none. |
| PT-4 | P1 | Routing / guard | `/visit-summary` (and aliases `/medical-records`, `/billing`) and `/mobile-worker` render without `ProtectedRoute`. The records page self-checks, but `MobileWorkerPage` calls `/patient-records?view=mobile` and `/ai/parse-homeopathy` with no role guard. | `app/router/AppRouter.tsx:47-50`; `MobileWorkerPage.tsx:164,190,227` | Wrap in `ProtectedRoute` with explicit roles; the server remains authoritative. |
| PT-5 | P1 | Payments | Demo checkout returns `success:true` with a transaction reference. That is acceptable in demo, but the same success-shaped object flows through shared UI and could be mistaken for settlement. | `billing-finance/api/paymentGatewayService.ts`; `PayConsultationModal.tsx` | Distinct `simulated` result type that UI must render differently. |
| PT-6 | P1 | Consent / compliance | Cookie consent is stored but **never consulted**. `COOKIE_CONSENT` is referenced only by the banner, analytics defaults to **on** in the preferences UI, and telemetry does not gate on it. | `CookieConsentBanner.tsx:11,14-30`; no other reference to `STORAGE_KEYS.COOKIE_CONSENT` | Default optional categories off; `telemetry`/GA read consent before sending. |
| PT-7 | P2 | Resilience | Invoice fallback and consent banner call `JSON.parse(localStorage…)` and `localStorage.*` without try/catch, so a corrupt value or Safari private mode breaks the view. | `billingService.ts:7-10`; `CookieConsentBanner.tsx:14-40` | Safe storage wrapper (already a pattern elsewhere). |
| PT-8 | P2 | Performance | Patient landing pays for admin-only and feature-flagged code: eager Chatbot, CartDrawer (flag off), Orders/Tracking modals (flag off), full phone metadata. | `app/App.tsx:11-20,64-73`; `AppRouter.tsx:4` | Lazy-mount overlays; `libphonenumber-js/min`. |
| PT-9 | P2 | Booking | No idempotency key on `POST /book-appointment`; double submit or retry can create duplicates. The transport supports `idempotencyKey` but it isn't used. | `schedulingService.ts:70-75`; `httpClient.ts:52-57` | Pass `idempotencyKey: true`; backend dedupe. |
| PT-10 | P2 | Booking | End time is computed client-side from the parsed ISO start + fixed duration. DST and clinic-timezone correctness depend on `slotMapping.ts` (504 LOC) with no DST boundary tests. | `AppointmentsPage.tsx:341-349`; `core/timezone/slotMapping.ts` | Server returns slot instants; add DST fixtures (e.g. US/EU transitions for overseas patients). |
| PT-11 | P2 | Hooks correctness | `AppointmentsPage` has missing deps (`tenant.doctors`, `selectedDoctor`) and synchronous `setState` in effects, which risk stale doctor/slot selection after tenant switch. | lint: `AppointmentsPage.tsx:161,173,199,227` | Derive in render; fix deps. |
| PT-12 | P2 | Architecture | `VisitSummaryPage` coordinates records, invoices, profile edit, cart and multiple modals. `ChatbotWidget` is 760 LOC of scripted flows inside a component. | `VisitSummaryPage.tsx:1-31`; `ChatbotWidget.tsx` | Split per portal tab; move bot script to data. |
| PT-13 | P2 | i18n | `src/i18n` exists, but consent, records and booking copy are hardcoded English. Currency formatting is INR-centric (`formatINR`) in shared surfaces. | `CookieConsentBanner.tsx`; `VisitSummaryPage.tsx`; `OrdersModal.tsx:3` | Route strings through i18n; use tenant currency formatter. |
| PT-14 | P2 | a11y | Consent preference toggles are styled `div`s without labelled inputs; visit summary overflows narrow screens (earlier viewport run). | `CookieConsentBanner.tsx` preference controls | Labelled checkboxes; responsive table→card. |
| PT-15 | P2 | Correctness | `trackingId` and other IDs are interpolated into paths without encoding. | `dispensaryService.ts:12`; `clinicalService.ts:10,43` | `encodeURIComponent`. |
| PT-16 | P3 | Feature | No patient reschedule/cancel; profile edits are not persisted. | — | Product decision; hide edit until it persists. |
| PT-17 | P3 | Dead code | Cart/pharmacy shell is mounted behind `ENABLE_CART=false`. | `app/App.tsx:64`; `core/config/app.ts:65` | Lazy import keeps it out of the bundle until enabled. |

---

## 8. Performance review

| Area | Observation | Impact | Recommendation |
|---|---|---|---|
| Initial JS | 803 KB raw / 236 KB gz for every visitor | Slow first paint on 3G/low-end Android (the target patient demographic) | Budget ≤150 KB gz: lazy overlays, slim phone metadata, split `store` chunk |
| Admin route | +≈200 KB gz incl. `xlsx` | Slow first admin open; xlsx parse cost on main thread | Dynamic import in handler; Web Worker for large sheets |
| Re-render fan-out | `AppContext` provider recomputes slice values on any reducer change; admin tabs read broad context | Typing in admin forms can re-render whole dashboard | Per-slice providers; `useSyncExternalStore` selectors |
| List rendering | Patient records, roster, inventory render full lists with per-row derived filtering | O(n×m) per render | Index once; paginate server-side (APIs already support `limit/offset`) |
| Timers/effects | Untracked toasts, `setState` in effects (30), idle timer `Date.now` in render | Extra renders; StrictMode inconsistencies | Fix lint warnings; central toast |
| Network | No request timeout; some lists fetch 200-item pages in a loop (`offset`) | Hung UI; large payloads | Timeout + abort on unmount/tenant change; cursor pagination |
| Measured | Prior warm-navigation p95 ≈ 30-90 ms (synthetic demo) | Good warm performance | Re-measure cold load on throttled mobile after fixes |

---

## 9. Architecture assessment

**What's good**
- Clear domain slicing (`iam-auth`, `scheduling`, `clinical-ehr`, `billing-finance`, `dispensary-pharmacy`, `patient-engagement`, `tenant-governance`) with `core/` and `shared/` layers and an architecture check in CI.
- One typed transport with auth/tenant/request-id headers, retries limited to GETs, and idempotency key support.
- Route-level code splitting; error boundaries at root and dashboard level; update notifier for stale assets.
- Explicit demo-vs-real gating already exists in booking, feedback, checkout and media. The pattern is right but applied inconsistently.

**Structural problems**
1. **Two state worlds.** Domain services (`domains/*/api`) and the legacy `AppContext` both own mutations for the same entities (invoices, visit summaries). Every P0/P1 wiring defect in this review sits in the legacy path.
2. **God containers.** `AdminDashboard` + `AdminModalOrchestrator`, `SuperAdminDashboard`, `OverviewTab`, `AppContext`, `ChatbotWidget` together hold ≈3.9k LOC of mixed concerns.
3. **No server-state layer.** `core/api/query` exists, but dashboards still hand-roll loading/error/refetch. There is no shared cache, dedupe or invalidation, so tabs show stale data after mutations elsewhere.
4. **Privilege is computed in several places** (URL, role checks in layout, `ProtectedRoute`, `StaffWorkspace`, `AssignedPartnerGate`) instead of one capability model.
5. **Routing is hand-written** with three partial tables.

**Target architecture (incremental)**

```mermaid
flowchart LR
  Session[Server-confirmed session<br/>user, tenant, capabilities] --> Caps[useCapabilities]
  Caps --> Routes[Single route table<br/>path, aliases, page, tab, capability]
  Routes --> Guard[Route guard + layout]
  Guard --> Tabs[Per-tab containers]
  Tabs --> Q[Server-state hooks<br/>query + mutation, cache, invalidation]
  Q --> Svc[domains/*/api typed services + DTO validation]
  Svc --> HC[httpClient: timeout, abort, retry, idempotency]
  Tabs --> UI[shared/ui primitives]
```

Migration order: X-2 (kill raw fetch) → introduce `useMutation`/`useQuery` wrappers over existing services → move Billing, then Patients, then Overview to per-tab containers → retire `AppContext` slices one at a time → route table + capabilities.

---

## 10. Test and quality gaps to close

| Gap | Suggested test |
|---|---|
| Demo data in prod bundle | CI step: `vite build && ! grep -rE "Admin@12345\|@agastyahomoeo.com" dist/` |
| Silent mutation failure | Vitest: mock `fetch` 401/500 on invoice confirm → UI shows error, state unchanged |
| Identity change leakage | Login patient A → logout → login B → assert no A records in state/storage |
| Route integrity | Table-driven tests: every URL alias → page/tab; invalid `?page`/`?tab` → 404; back/forward |
| Role chrome | Anonymous at `/super-admin` and `/admin` → no privileged nav rendered |
| Booking | DST boundary, past-date, double-submit (single request with idempotency key) |
| Per-role E2E | Playwright smoke: super admin onboard → admin each tab → patient book + view records |

---

## 11. Finding index by severity

| Severity | IDs |
|---|---|
| **P0** | X-1, X-2, AD-1 |
| **P1** | X-3, X-4, X-5, X-6, X-7, X-8, SA-1, SA-2, AD-2, AD-3, AD-4, AD-5, AD-6, AD-7, PT-1, PT-2, PT-3, PT-4, PT-5, PT-6 |
| **P2** | X-9…X-15, SA-3…SA-11, AD-8…AD-17, PT-7…PT-15 |
| **P3** | X-16, SA-12…SA-15, AD-18, AD-19, PT-16, PT-17 |

### Review notes and limits
- All P0/P1 items were re-verified directly in source or in the production build after the agent pass. Several agent claims were corrected: `routes.config.ts` exists but is unused; the public `/hospitals` reads return a deliberate public projection, so they were downgraded from P1 to P2; the xlsx eager load was confirmed from the emitted chunk graph rather than source alone.
- P2/P3 line references come from the review agents and were spot-checked. Line numbers may drift with subsequent commits.
- Not exercised: real browsers/devices, screen readers, a deployed backend, payment/media providers, or production CDN/cache behaviour.
