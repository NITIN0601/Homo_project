# Code Audit and Readiness Status

**Status reviewed:** 2026-11-27
**Scope:** Checked-in frontend, FastAPI backend, database definitions, test commands, and documentation.
**Overall result:** Development prototype; **not production-ready** and not certified for real patient data.

This document supersedes older checklists in this file that marked broad security, scaling, and architecture findings as `DONE`. A code path, test, database constraint, feature flag, or previous successful local run does not establish a production control.

## Executive summary

The repository is a React SPA backed by one FastAPI modular monolith, with optional local PostgreSQL/Supabase-related containers and JSON/demo persistence paths. Frontend feature areas and backend routers exist, but several end-to-end integrations are incomplete, mock-only, disabled, or unverified. The current wiring inventory is [WIRING_AND_DATA_FLOW.md](WIRING_AND_DATA_FLOW.md).

| Area | Current evidence | Status |
|---|---|---|
| Frontend | `npm run test:frontend`: 44 files; 233 passed, 3 skipped. `npm --prefix frontend run build`: passed. | Verified for this local snapshot only |
| Frontend boundaries | `npm --prefix frontend run check:arch`: one cross-domain import from tenant governance into an internal IAM component. | Failing |
| Backend | `npm run test:all` stopped in backend tests: 23 errors, including missing `aiofiles`; one config test reports an invalid Fernet key. | Blocked / failing |
| API contracts | Route inventory and selected synthetic read-only checks are documented in [API_TESTING_GUIDE.md](API_TESTING_GUIDE.md). Some frontend targets are missing or mismatched. | Partial |
| Database | DDL and migrations are checked in. Runtime migration state, application use, RLS/grants, and tenant isolation were not validated. | Unverified |
| Clinical, AI, media, payment, notification | Some UI and route paths exist; real providers, writes, persistence, and full flows are not verified. Some production paths return 503. | Partial / gated |
| Security and privacy | Selected role checks, validation, token handling, and tenant filters exist. No complete resource authorization or regulatory certification is established. | Incomplete |

Do not describe the repository as HIPAA-compliant, zero-PHI, lossless, production-scalable, or fully tenant-isolated. Do not use real patient information.

## Current architecture

- **Frontend:** `frontend/src/app`, `core`, `domains`, `shared`, `mocks`, and test directories. Domain folders organize the SPA; they are not separately deployed services.
- **Backend:** `backend/main.py` mounts domain routers in one FastAPI application. Routers share process, persistence, configuration, and security dependencies.
- **Persistence:** Local JSON/demo code and PostgreSQL-related definitions coexist. Confirm the active backend path and database initialization before assuming writes are durable.
- **Integration:** The UI often calls frontend domain services, which call shared transports and backend routes. Raw fetches and provider-specific calls may bypass shared authentication or target unavailable services; see the data-flow guide.

The canonical layout is [FILE_HIERARCHY.md](../FILE_HIERARCHY.md). For architectural boundaries and extension guidance, see [ARCHITECTURE.md](ARCHITECTURE.md).

## Highest-priority gaps

1. **Resolve frontend boundary failure.** `tenant-governance/pages/JoinHospitalPage.tsx` imports an internal IAM component. Depend on the IAM public API rather than a domain-internal path, then rerun the architecture check.
2. **Make backend tests reproducible.** Restore the declared dependencies in a supported environment, repair the invalid test Fernet configuration, then rerun targeted and full suites. Do not report the backend suite as passing until then.
3. **Close API/client contract gaps.** Missing/mismatched event-stream, audit, tenant-config, clinical-storage, and upload hash-check targets are listed in [API_TESTING_GUIDE.md](API_TESTING_GUIDE.md). Fix contracts at both caller and route or remove unsupported callers.
4. **Prove authorization at resource level.** Verify every read/write against authenticated identity, role, and assigned tenant, including negative cross-tenant cases. Do not rely on client tenant headers, hidden views, feature flags, or UI gating.
5. **Establish persistence and migrations.** Verify the exact Compose initialization path, run migrations against a disposable database, and test PostgreSQL-backed writes, rollback, backup, and restore. Existing volumes do not automatically replay initialization scripts.
6. **Keep providers gated until verified.** Clinical media/AI, billing/payment, pharmacy ordering, messaging, and external calendar integrations require provider credentials, failure handling, persistence, and end-to-end tests before being presented as operational.
7. **Review privacy and operations.** Test log redaction, secrets management, rate limits, deployment headers, monitoring, recovery objectives, and incident response with an approved environment.

## Verification commands

Run from the repository root:

```bash
npm run test:frontend
npm --prefix frontend run build
npm --prefix frontend run check:arch
npm run test:backend
npm run test:all
```

The results above are the recorded local snapshot, not an assertion that the current checkout or another environment has been revalidated. `npm run test:all` currently stops when backend tests fail.

## Readiness decision

**No-go for production or real patient data.** Reassess only after the backend suite is reproducible and passing, route/client contracts are aligned, tenant-scoped authorization and persistence are demonstrated against the actual deployment database, provider flows are tested end to end, and an independent privacy/security review accepts the operational controls.
