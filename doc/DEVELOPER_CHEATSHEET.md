# Developer Cheatsheet

**Reviewed:** 2026-11-27
**Project status:** Development prototype. See [current architecture](ARCHITECTURE.md) and [wiring status](WIRING_AND_DATA_FLOW.md) before extending a workflow.

## Where code lives

| Area | Current path | Responsibility |
|---|---|---|
| Frontend app | `frontend/src/app/` | Composition, routes, providers, layout, application state |
| Frontend shared platform | `frontend/src/core/` | API transport/contracts, tenancy, security, timezone, config, observability |
| Frontend business domains | `frontend/src/domains/` | `iam-auth`, `tenant-governance`, `scheduling`, `clinical-ehr`, `dispensary-pharmacy`, `billing-finance`, `patient-engagement` |
| Shared frontend UI | `frontend/src/shared/` | Reusable UI, forms, hooks, and utilities |
| Synthetic fixtures | `frontend/src/mocks/` | Mock-mode data only; never production accounts or records |
| Backend application | `backend/main.py` | One FastAPI app; mounts domain routers under `/api/v1` |
| Backend HTTP contracts | `backend/routes/`, `backend/schemas/` | Route handlers and request/response models |
| Backend domain logic | `backend/services/` | Persistence and integration services |
| Database | `db/schema.sql`, `db/migrations/` | SQL definitions; not proof of deployed schema or runtime usage |

Use the [repository hierarchy](../FILE_HIERARCHY.md) for a maintained overview. Do not copy user or patient data from `backend/data/` into source control.

## Add or change an end-to-end feature

1. Select the owning frontend domain and define the user flow and failure states.
2. Add a typed domain API method using the shared authenticated transport where applicable. Avoid direct `fetch()` unless the transport difference is intentional and tested.
3. Implement or update backend schema, route, authorization, service, and persistence behavior. Register new routers in `backend/main.py`.
4. Confirm the authoritative store, tenant ownership rules, and migration behavior. Do not convert errors into empty/success-shaped demo responses.
5. Add focused tests for success, validation, unauthorized and wrong-tenant access, plus relevant dependency failures.
6. Update the [wiring matrix](WIRING_AND_DATA_FLOW.md), [API guide](API_TESTING_GUIDE.md), and database guide if schema/setup changed.
7. Verify frontend tests/build/boundaries and backend tests in the supported dependency environment.

Cross-domain frontend imports must use another domain's public exports. The current architecture check reports a `tenant-governance` → internal `iam-auth` import; see the [frontend review](FRONTEND_ARCHITECTURE_REVIEW.md).

## Local checks

```bash
npm run test:frontend
npm --prefix frontend run build
npm --prefix frontend run check:arch
npm run test:backend
```

The 2026-11-27 local snapshot had frontend tests/build pass, one architecture-check failure, and backend test errors. These commands do not establish end-to-end or production readiness; see [Run & Test Guide](RUN_AND_TEST_GUIDE.md).
