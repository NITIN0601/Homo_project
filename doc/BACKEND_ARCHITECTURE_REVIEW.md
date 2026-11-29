# Backend Architecture Review

**Reviewed:** 2026-11-27
**Overall status:** Development prototype; no production or regulatory readiness claim.

## Current shape

The backend is one FastAPI modular monolith. `backend/main.py` registers domain routers under `/api/v1`; the routers share the process, configuration, authorization helpers, services, and persistence adapters. SQL definitions and a local Compose topology coexist with JSON/demo paths. They are not independent business microservices.

Main code areas:

- `backend/core/`: configuration, security/dependencies, audit, tenancy helpers.
- `backend/routes/`: auth/team, hospital, scheduling, clinical, billing, dispensary, communications, feedback, reviews, telemetry.
- `backend/schemas/`: Pydantic contracts.
- `backend/services/` and `backend/shared/`: domain integrations, persistence, shared helpers.
- `db/schema.sql` and `db/migrations/`: database definitions; deployment state is not verified.

## Current blockers and verification boundary

| Area | Current finding |
|---|---|
| Tests | Backend suite did not pass in the available environment: 23 errors, including missing `aiofiles` and an invalid Fernet key in a config test. |
| API wiring | Frontend event-stream, audit, tenant-config, clinical-storage, and hash-check paths include missing or mismatched contracts; billing has a permission/contract mismatch. See [API Testing Guide](API_TESTING_GUIDE.md). |
| Tenant authorization | Role and tenant checks exist on selected handlers, but complete resource-level clinical isolation is not certified. Client-supplied tenant headers are not authorization. |
| Persistence | JSON and PostgreSQL-related implementations coexist. Database migrations, active runtime adapter, grants/RLS, and transaction behavior were not verified. |
| External services | AI, email/WhatsApp, calendar, storage, and payment providers were not exercised end to end. Some production operations are explicitly gated. |
| Operations | No production database, backup/restore, load, recovery, or deployment security test was run. |

This source review is not a penetration test, HIPAA assessment, or legal certification. Do not use real patient information.

## Detailed source findings

The following items preserve the concrete backend findings from the 2026-11-25 source review. No application source files were changed during the subsequent documentation-only update, but these findings have not been independently retested against a deployed database or provider environment. Revalidate each before using it as a release decision.

| Priority | Finding | Source area and impact | Required next step |
|---|---|---|---|
| P0 | Clinical route authentication is inconsistent | [`clinical_records.py`](../backend/routes/clinical_records.py): selected patient-record, timeline, prescription, and recording operations were found without a consistently mandatory authenticated actor/resource check. | Require valid identity, patient/encounter relationship, tenant, and operation permission before lookup/mutation; add anonymous and wrong-owner tests. |
| P0 | Tenant ownership checks are inconsistent | Clinical list, invoice/export, inventory, order, hospital/doctor, and visit paths have had incomplete resource-scoped checks. Some logic relies on names or request state/header context. | Use a server-derived request context; scope every query and mutation by verified membership and resource ownership; reject unknown/inactive tenants. |
| P0 | Direct database/API paths can bypass application checks | [`schema.sql`](../db/schema.sql) has RLS policies using `USING (true)` / `WITH CHECK (true)` and broad service-role access. Gateway/PostgREST exposure must be evaluated separately from FastAPI RBAC. | Restrict direct access to private data, use least privilege, audit view semantics, and run negative tests against the actual PostgREST/database roles. |
| P0 | Tracked runtime datasets may contain sensitive-shaped fields | The earlier repository review found runtime data files under [`backend/data/`](../backend/data/) tracked with populated identity/clinical/account/invitation/log fields. This is not proof that the data describes real people. | Treat provenance as restricted; remove/replace only under an approved data-handling process, inspect repository history and build contexts, and create safe clean-install bootstrap behavior. |
| P0 | Public configuration may include private integration fields | Tenant configuration combines public profile/branding with credential-shaped provider/payment/social fields; public serializers must not return whole stored objects. See [`hospital routes`](../backend/routes/hospital.py) and [`hospital service`](../backend/services/hospital_service.py). | Split public and private DTOs, move secrets to a server-side secret store, and test with synthetic sentinel secrets. |
| P0 | AI/media flows can send or fabricate clinical content | Earlier review found a live parsing path that did not use an existing sanitization helper and demo/heuristic clinical outputs that could appear successful outside a strict mock boundary. See [`clinical records routes`](../backend/routes/clinical_records.py) and [`Voice Studio client`](../backend/services/voicestudio_client.py). | Gate incomplete clinical processing; minimize outbound data; require approved providers/consent; label provenance and never emit synthetic results as real clinical facts. |
| P1 | Production startup/configuration validation needs a valid-path test | Earlier review found a production JWT validation condition that rejected valid settings, while the combined test run also reported an invalid Fernet test key. See [`config.py`](../backend/core/config.py) and [`JWT claim tests`](../backend/tests/test_jwt_claim_validation.py). | Test both valid and invalid production configurations with synthetic secrets; do not bypass by deploying in development mode. |
| P1 | Route/service contracts drift | Audio upload and file-hash paths had incompatible parameters/return shapes; record creation had a response-shape mismatch; Google invite acceptance lacked a verified identity token in one path. | Reconcile caller, schema, service and result type; add route tests for success, duplicate, unavailable provider, and post-write response behavior. See [API Testing Guide](API_TESTING_GUIDE.md). |
| P1 | JSON file writes are not database transactions | Atomic replacement does not make read/modify/write across workers transactional; local locks/caches are not shared across replicas. Some persistence failures have been handled without surfacing a failed API operation. | Use an authoritative transactional live store; keep JSON behind an explicit demo adapter; propagate persistence errors. |
| P1 | Scheduling sync and conflict rules need database-backed verification | Prior review found unstable IDs/time mapping in synchronization, global rather than doctor/tenant-specific conflict checks, and a database uniqueness rule that does not necessarily model intervals. | Preserve stable IDs, UTC instants and facility timezone; enforce tenant/doctor capacity atomically and test concurrent requests. |
| P1 | Fallbacks can blur empty, failed, and stale data | Prior review found database-empty results that could fall back to local data, truthiness-based numeric defaults that could replace legitimate zero values, and reconciliation assumptions about schema/conflicts. | Distinguish empty/unavailable/stale states; use explicit null checks; validate DTOs and allowlisted persistence mappings. |
| P1 | Authentication and runtime state need distributed-system review | Earlier review identified process-local OTP/attempt/revocation/rate-limit state and token verification policy gaps. Delivery and login paths must be checked against current code before enabling them. | Use shared bounded state where required; verify issuer/audience/expiry, MFA, revocation, rate limits, delivery, and membership changes. |
| P1 | Feature flags do not consistently disable backend operations | Tenant feature dictionaries and frontend visibility can exist without route-level checks or router composition changes. | Define feature dependencies and enforce availability server-side as well as in navigation; disabled features must not start queries, streams, or mutations. |
| P1 | Deployment files do not by themselves establish a production topology | Public host ports, development defaults, missing TLS/security-header/cache/upload/SSE details, fixed container names, and untested readiness/provider paths were recorded in the source review. | Review the actual target deployment, secrets, firewall, TLS, proxy limits, health checks, scaling/state, and provider endpoints. |
| P1 | Schema initialization and migration paths can diverge | Fresh Compose initialization, the consolidated schema, ordered migrations, and the JSON migration utility do not necessarily apply the same changes to an existing database. | Choose one versioned migration workflow, use a migration ledger, test clean install and upgrade, and verify backfills/schema parity. |
| P1 | Audit/telemetry is not guaranteed PHI-free or tamper-proof | Raw exception/clinical details and caller-provided fields may enter local logs or telemetry; regex redaction is not de-identification. | Separate operational telemetry from clinical audit, allowlist payloads, bound input sizes, restrict access, and define retention. |
| P1 | Readiness, CI, and test results are narrower than release validation | A process-ready flag or unit-test pass does not prove database reconciliation, providers, authorization, backups, or deployment behavior. | Add reproducible CI plus isolated database/provider contracts, security-negative cases, migration/restore, and load tests. |

### Further architectural consequences

- **A modular monolith is the current default.** Keep domain routers, services, schemas, and ownership boundaries explicit, but do not add independently deployed services before persistence, auth, and integration contracts are stable.
- **Do not promise feature detachability yet.** Router registration, tenant flags, and frontend visibility do not form one feature lifecycle. A future module contract should bind routes, permissions, dependencies, background work, and cleanup.
- **Prefer one source of truth per workflow.** Reads must not silently switch between PostgreSQL and JSON based on empty/failure states; writes must not return success after persistence failure.
- **Do not infer production scaling from locks or connection pools.** Filesystem locks, per-process caches, local rate limits, and a shared HTTP client solve narrower problems than cross-replica transactions and bounded workload.

## Extension pattern

For a new backend capability, define the request/response schema, implement a route with explicit authentication and tenant/resource authorization, put reusable business behavior in a service, choose a persistence adapter, and register a new router in `backend/main.py`. Add tests for valid, unauthorized, wrong-tenant, invalid-input, and dependency-failure cases. Update the [wiring map](WIRING_AND_DATA_FLOW.md) and [API guide](API_TESTING_GUIDE.md).

## Recheck commands

```bash
npm run test:backend
npm run test:all
```

Use the supported Python environment and installed manifest dependencies. Do not report the backend tests as passing until the current failures are resolved and the suite is rerun.
