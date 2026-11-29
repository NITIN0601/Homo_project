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

## Flow status matrix

| Feature | Frontend entry / service | Backend contract | Current status and evidence boundary |
|---|---|---|---|
| Sign-in, registration, MFA, invite acceptance | `domains/iam-auth`; `authService`, `tenantTeamService` | `/api/v1/auth/*`, `/api/v1/team/*` | UI and handlers exist. Isolated demo account flows were previously exercised; this audit did not rerun them. Production bootstrap, existing-account linking, and some onboarding paths are incomplete. |
| Assigned tenant and customization | `app/AssignedPartnerGate.tsx`; `tenant-governance/api/hospitalService.ts` | `/hospitals`, `/hospitals/{id}`, `/hospitals/{id}/features`, `/super-admin/*` | Tenant config lookup and UI exist. Account assignment is single-tenant; do not treat a theme or feature switch as authorization or proof of cross-tenant isolation. |
| Booking and availability | `domains/scheduling/api/schedulingService.ts`; `AppointmentsPage.tsx` | `/scheduling/availability`, `/book-appointment`, `/appointments*` | Synthetic/API paths and focused tests exist. Local JSON persistence is used in demo paths; PostgreSQL transactions, distributed concurrency, and external calendar sync were not verified. |
| Calendar blocks and holidays | `domains/scheduling`; `AppContext.tsx` lifecycle | `/blocked-dates*`, `/calendar/holidays`, `/calendar/check-date` | Staff calendar operations are implemented in the isolated backend. PostgreSQL durability and external leave synchronization are not established. |
| Clinical records and visit summaries | `domains/clinical-ehr/api/clinicalService.ts` | `/patient-records`, `/visit-summaries`, `/patients/{id}/visits` | UI/routes exist, but real-data access is gated pending verified patient and tenant assignment; production clinical persistence is not complete. |
| AI parsing and JEV | `clinicalService` and Voice Studio UI | `/ai/parse-homeopathy`, `/ai/jev-classify`, `/ai/jev-repertorize` | Parsing is explicitly marked simulated in mock mode; real clinical AI/classification returns `503` until consent/provider/clinical validation is configured. Not clinical decision support. |
| Audio, recordings, prescription upload | Clinical media/Voice Studio components and upload helpers | Recording and `/patients/{id}/upload-prescription`; hash check `/upload/check-file-hash` | Production media operations are restricted. The API guide identifies a generic frontend `/clinical-storage/upload` target as unregistered and an image-hash caller/route mismatch. Do not upload real media. |
| Invoices and payment | `domains/billing-finance/api/billingService.ts` | `/consultation-invoices*`, `/validate-payment` | Billing writes/reads return `503` outside mock mode pending durable tenant-scoped storage. Payment validation checks input shape only; it is not payment processing. The documented patient payment update contract/permission mismatch remains. |
| Inventory, orders, dispatch | `domains/dispensary-pharmacy/api/dispensaryService.ts` | `/inventory*`, `/orders*`, `/logistics/track/*` | UI and API handlers exist; demo/local data paths are not proof of durable fulfillment or live courier integration. |
| Email and WhatsApp | `domains/patient-engagement/api/communicationService.ts` | `/email/send`, `/whatsapp/*` | Service and route integrations exist with demo/provider paths. Real recipient delivery was not tested in this audit. |
| Feedback | Patient engagement feedback service/UI | `/feedback*` | Authenticated tenant-scoped routes and tests exist. Production persistence and full browser-to-database flow were not exercised here. |
| Google Reviews | `GoogleReviewsPage`, `googleReviewsService` | `/hospitals/{id}/google-reviews` | Provider-backed route exists and is opt-in per tenant. Requires Places configuration; provider call was not exercised in this audit. |
| Social links and Instagram | Patient engagement/configuration UI | `/social/{hospital_id}*` | Backend route family exists. Document and test before claiming the provider is connected end-to-end. |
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

The current [API Testing Guide](API_TESTING_GUIDE.md#6-wiring-audit-findings) lists these concrete findings: event-stream target returns `404`; remote audit-trail target is absent; tenant config path is double-prefixed and unregistered; generic clinical storage upload is absent; image hash caller path does not match the backend route; raw polling/mobile calls bypass common auth/tenant headers; and billing submission has contract/permission mismatches. Treat these as open wiring issues, not documentation-only caveats.

## Verification snapshot

On 2026-11-27, frontend tests passed (44 files, 233 passed, 3 skipped) and the frontend build/type-check passed. The frontend architecture checker failed on a cross-domain deep import in `tenant-governance/pages/JoinHospitalPage.tsx`. Backend tests did not pass in the available environment (missing `aiofiles`; invalid Fernet test key). No live API, external provider, production database, clinical write, or payment flow was run in this audit.
