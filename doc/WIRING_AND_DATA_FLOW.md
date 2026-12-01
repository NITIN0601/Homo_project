# Feature Wiring and End-to-End Status

**Reviewed:** 2026-11-27
**Status:** Source map, not a production-readiness certification. Use synthetic data only. See the [API Testing Guide](API_TESTING_GUIDE.md) for request contracts and known route mismatches.

## Request path

```text
React page/component
  -> frontend/src/app/api/apiServiceFacade.ts
  -> owning frontend/src/domains/<domain>/api/*Service.ts
  -> shared HTTP client or a legacy/direct transport
  -> FastAPI app in backend/main.py
  -> backend/routes/<domain>.py
  -> service / JSON store / Supabase connector / external provider
```

The facade and backend route composition are real extension points. Not all callers use them consistently: legacy polling, mobile clinical calls, and some upload/provider paths bypass shared transport. Do not infer a working end-to-end flow from a component, feature flag, route in OpenAPI, or successful mock response.

Backend `USE_MOCK_DATA` is loaded at process startup; changing it requires restarting every worker with consistent configuration. The former HTTP mode switch is removed. Frontend and backend modes are configured independently and must be aligned; production validation rejects backend mock mode. This does not establish complete real-mode safety.

Doctor profile update routes reject doctor identity and partner-assignment fields. Nested doctor customization may supply an ID as a lookup, but cannot change the partner assignment; resolving a license alias preserves the roster ID. The selected transfer policy is a separate destination profile, retained source history and resolved appointments before source deactivation. No transfer workflow or reliable appointment-resolution enforcement is implemented; existing deletion/deactivation does not implement that policy.

Appointment, invoice and order list filtering uses the authenticated user's partner, not tenant headers; unassigned users and unknown roles are rejected, and staff need the relevant read permission. Patients cannot write visit summaries. Real-mode shared authentication dependencies recheck account and membership state, but direct token-verifier call sites and route policies still need review. These checks do not establish transactional storage or system-wide tenant isolation; appointment reads still load records before filtering.

## Flow status matrix

| Feature | Frontend entry / service | Backend contract | Current status and evidence boundary |
|---|---|---|---|
| Sign-in, registration, MFA, invite acceptance | `domains/iam-auth`; `authService`, `tenantTeamService` | `/api/v1/auth/*`, `/api/v1/team/*` | Connected password sign-in no longer submits the previously selected partner; the server resolves a single active membership and, after MFA, the assigned-partner gate loads that partner. Multiple memberships require a selection flow that is not implemented. Patient accounts are rejected until patient membership is implemented rather than being issued staff identities. Demo accounts select their configured mock partner; demo data is not proven isolated. Sessions restore identity from verified token claims, not stored profiles; cross-tab login requires each tab's own token. Real-mode shared authentication dependencies and refresh recheck active account and membership state and use current permissions. Logout, refresh and MFA use database-backed token/session revocations, but migration 008 and cross-worker behavior have not been verified on a live database. A failed logout clears local credentials and displays a warning that the server session may remain active. Direct verifier call sites, production bootstrap, account linking, and live integration remain incomplete. |
| Partner team demo | `TeamManagementTab`; `demoTeamService` | Browser storage in mock mode; `/api/v1/team/*` and `/api/v1/auth/*` in connected mode | Demo roles and invitations are stored per partner in the browser, and the displayed member is the matching signed-in demo administrator. Invitations and resends do not send email or create accounts, and simulated roles do not grant access. Use synthetic details; browser storage is not a tenant isolation or authorization boundary. Connected mode does not fall back to demo data and requires the backend and its team storage. |
| Partner dashboard identity | `AdminDashboard`; `useAuth` | Current authenticated profile | The header displays the signed-in user and tenant role when present, otherwise the applicable administrator label. This is display-only; the full dashboard requires admin or super-admin. |
| Staff workspace | `StaffWorkspace`; `AssignedPartnerGate`; `usePartnerInventory` | `/api/v1/hospitals/{hospital_id}/inventory` | Staff with `inventory.read` can view their assigned partner's inventory read-only. Staff cannot use other admin dashboard sections through this workspace; connected requests are checked by the server, and failures are displayed. Demo inventory is synthetic shared data, not a tenant isolation boundary. Staff account provisioning, other role-specific workspaces, writes and live database/authorization verification remain open. |
| Assigned tenant and customization | `app/AssignedPartnerGate.tsx`; `tenant-governance/api/hospitalService.ts` | `/hospitals`, `/hospitals/{id}`, `/hospitals/{id}/features`, `/super-admin/*` | Tenant config lookup and UI exist. Account assignment is single-tenant; do not treat a theme or feature switch as authorization or proof of cross-tenant isolation. |
| Booking and availability | `domains/scheduling/api/schedulingService.ts`; `AppointmentsPage.tsx` | `/scheduling/availability`, `/book-appointment`, `/appointments*` | Connected appointment sync compares complete returned records. In real backend mode, all appointment status changes, including cancellation and starting a consultation, return 503 before either store is modified; synthetic backend status changes remain available. Connected UI actions show failures and update state only after success. Cancellation reasons are not recorded. Other booking writes still use JSON/Supabase split persistence. Durable transactions, distributed concurrency, and external calendar synchronization remain unverified. |
| Calendar blocks and holidays | `domains/scheduling`; `AppContext.tsx` lifecycle | `/blocked-dates*`, `/calendar/holidays`, `/calendar/check-date` | Staff calendar operations are implemented in the isolated backend. PostgreSQL durability and external leave synchronization are not established. |
| Clinical records and visit summaries | `domains/clinical-ehr/api/clinicalService.ts` | `/patient-records`, `/visit-summaries`, `/patients/{id}/visits` | UI/routes exist, but real-data access is gated pending verified patient and tenant assignment; production clinical persistence is not complete. |
| AI parsing and JEV | `clinicalService` and Voice Studio UI | `/ai/providers`, `/ai/parse-homeopathy`, `/ai/jev-classify`, `/ai/jev-repertorize` | The authenticated provider catalog lists five planned integrations, all unavailable; it does not configure or invoke them. A backend synthetic-only adapter/tenant-secret interface is tested with fakes but is not exposed by an API or a clinical authorization boundary. Parsing rejects client AI credentials and parsing/JEV require partner AI entitlement. Mock output is simulated; entitled real-mode clinical AI/classification returns `503` until tenant secret storage, consent, provider approval, audit, retention and clinical validation are configured. Not clinical decision support. |
| AI Governance | Super-admin feature governance and partner admin dashboard | `/super-admin/hospitals/{id}/features`, `/hospitals/{id}/ai-governance` | Super admins control the partner entitlement; scoped admins can view and, in backend synthetic mode, update provider/model metadata. Parsing and JEV endpoints check the partner entitlement. Secrets and token usage are unavailable, and other AI/demo paths are not yet comprehensively gated. |
| Audio, recordings, prescription upload | Clinical media/Voice Studio components and upload helpers | Recording and `/patients/{id}/upload-prescription`; hash check `/upload/check-file-hash` | Production media operations are restricted. Hash registration uses the declared route but only stores hash metadata; the generic frontend `/clinical-storage/upload` target remains unregistered. Do not upload real media. |
| Invoices and payment | `domains/billing-finance/api/billingService.ts` | `/consultation-invoices*`, `/validate-payment` | Billing writes/reads return `503` outside mock mode pending durable tenant-scoped storage. Payment validation checks input shape only; it is not payment processing. The documented patient payment update contract/permission mismatch remains. |
| Inventory, orders, dispatch | `domains/dispensary-pharmacy/api/dispensaryService.ts` | `/hospitals/{hospital_id}/inventory`, `/inventory*`, `/orders*`, `/logistics/track/*` | Connected admin inventory reads are partner-scoped and read-only; an empty page is accepted only if the database partner record is accessible. An unprovisioned or inaccessible partner returns 503, not an empty inventory. The new table and endpoint require migration and live verification; onboarding does not yet synchronize the partner to the database. Legacy unowned inventory is not assigned, and legacy real-mode inventory reads/writes return 503. Inventory provisioning, mutations and ordering remain unimplemented; offset pagination is not a consistent snapshot during concurrent changes. Other simulated order/dispatch paths remain open. Tracking is authenticated and tenant/owner-scoped in mock mode; real tracking remains unavailable. Existing browser demo tracking uses local state, not the backend. Records lacking verified patient ownership need migration; live courier integration and durable fulfillment are unverified. |
| Email and WhatsApp | `domains/patient-engagement/api/communicationService.ts` | `/email/send`, `/whatsapp/*` | Service and route integrations exist with demo/provider paths. Real recipient delivery was not tested in this audit. |
| Feedback | Patient engagement feedback service/UI | `/feedback*` | Authenticated tenant-scoped routes and tests exist. Production persistence and full browser-to-database flow were not exercised here. |
| Google Reviews | `GoogleReviewsPage`, `googleReviewsService` | `/hospitals/{id}/google-reviews` | Provider-backed route exists and is opt-in per tenant. Requires Places configuration; provider call was not exercised in this audit. |
| Social links and Instagram | Patient engagement/configuration UI | `/social/{hospital_id}*` | Instagram dispatch requires an administrator assigned to the requested hospital or a super-admin; the service checks the resolved hospital as well. Focused API tests mock provider delivery; live delivery remains unverified. |
| Telemetry | Frontend telemetry client | `/telemetry/report` | Diagnostic ingestion route exists. It is not a clinical audit ledger or proof that all PHI is removed. |

## Backend route registration

`backend/main.py` mounts system, auth, team, scheduling, clinical, dispensary, billing, communications, hospital, feedback, Google Reviews, and telemetry routers beneath `/api/v1`. Confirm registration and the router's actual behavior before adding a corresponding frontend call.

## Adding a feature without creating an orphan path

1. Define the user action and owning domain; add the UI under that domain.
2. Define request/response types and a domain API method. Use shared authenticated transport where applicable.
3. Implement a backend schema, route, permission check, and service. Register the router in `backend/main.py` if it is new.
4. Choose the authoritative persistence adapter. Add a migration and tenant ownership constraints when data is persisted; do not silently fall back to empty/demo data on a failed write.
5. Add focused tests for success, unauthorized/wrong-tenant access, validation, provider/storage failure, and retry/idempotency as relevant.
6. Update this matrix and the [API Testing Guide](API_TESTING_GUIDE.md); add migration/setup steps to [db/README.md](../db/README.md) when needed.
7. Run the frontend build/tests/architecture checker and backend tests. Add a live integration test only against an isolated synthetic environment.

## Known missing or mismatched connections

With frontend mock mode disabled, initial appointments, calendar blocks, invoices and visit summaries no longer use old browser demo records or cross-tab storage updates. Those domains are cleared at session transitions and tenant switches; their sync cancels superseded requests and rejects stale session or tenant responses. Some reducer actions still write data to browser storage, and isolation of other domains is not comprehensively resolved. Backend polling errors are currently logged rather than presented as a complete loading/error state.

The current [API Testing Guide](API_TESTING_GUIDE.md#6-wiring-audit-findings) lists these concrete findings: event-stream target returns `404`; remote audit-trail target is absent; tenant config path is double-prefixed and unregistered; generic clinical storage upload is absent; raw polling/mobile calls bypass common auth/tenant headers; and billing submission has contract/permission mismatches. Hash registration now uses the declared route but does not upload media bytes. Treat these as open wiring issues, not documentation-only caveats.

## Verification snapshot

On 2026-11-27, frontend tests passed (44 files, 233 passed, 3 skipped) and the frontend build/type-check passed. The frontend architecture checker failed on a cross-domain deep import in `tenant-governance/pages/JoinHospitalPage.tsx`. Backend tests did not pass in the available environment (missing `aiofiles`; invalid Fernet test key). No live API, external provider, production database, clinical write, or payment flow was run in this audit.
