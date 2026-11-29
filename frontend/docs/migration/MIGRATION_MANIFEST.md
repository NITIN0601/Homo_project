# Frontend Structure and Migration Status

**Reviewed:** 2026-11-27
**Status:** The current source tree uses `app/`, `core/`, `domains/`, `shared/`, and `mocks/`. This file replaces the old path-by-path manifest, whose legacy paths, test counts, and `[MIGRATED]` claims were stale.

## Current source layout

| Layer | Responsibility | Extension rule |
|---|---|---|
| `frontend/src/app/` | Application composition, providers, route parsing, layout, and shared app state | Register new application-level routes/providers here. Keep domain behavior in its owning domain. |
| `frontend/src/core/` | Shared API transport/contracts, configuration, tenancy, security, timezone, and observability | Add reusable cross-domain infrastructure only; avoid importing domain internals. |
| `frontend/src/domains/` | `billing-finance`, `clinical-ehr`, `dispensary-pharmacy`, `iam-auth`, `patient-engagement`, `scheduling`, `tenant-governance` | Keep each feature's UI, API client, and model together. Export stable public entry points. |
| `frontend/src/shared/` | Reusable UI, forms, hooks, and utilities | Keep components domain-neutral and avoid dependency on domain state. |
| `frontend/src/mocks/` | Synthetic demo fixtures and mock behavior | Never treat fixtures as connected-mode accounts or production records. |
| `frontend/src/test/`, `frontend/src/tests/` | Unit, component, integration, security-oriented, and architecture tests | Exercise behavior and boundaries; mock mode is not proof of backend integration. |

For the repository-wide inventory, see [FILE_HIERARCHY.md](../../../FILE_HIERARCHY.md). For UI-to-route wiring and known missing integrations, see [WIRING_AND_DATA_FLOW.md](../../../doc/WIRING_AND_DATA_FLOW.md).

## Current boundary state

The frontend is organized by domain, but the boundary check currently reports a deep import from `tenant-governance/pages/JoinHospitalPage.tsx` into an internal IAM component. Replace it with a public IAM-domain export and rerun:

```bash
npm --prefix frontend run check:arch
```

The most recent recorded local result is 44 frontend test files, 233 passed and 3 skipped; the frontend build/type-check passed. These are a dated snapshot (2026-11-27), not an assertion that all frontend-to-backend flows work.

## Adding or moving frontend code

1. Identify the owning user workflow and place it in `domains/<domain>/`.
2. Keep HTTP calls in the domain API module and use shared authenticated transport where applicable.
3. Use the domain's public exports for cross-domain dependencies. Do not deep-import another domain's implementation.
4. Add or update the matching backend route, schema, permission check, and persistence path when the feature needs server behavior.
5. Add focused tests for the UI, API contract, authorization/failure behavior, and relevant tenant boundary.
6. Update the [wiring map](../../../doc/WIRING_AND_DATA_FLOW.md) and [repository hierarchy](../../../FILE_HIERARCHY.md).
7. Run frontend tests, build, and architecture checks; run backend tests in the supported dependency environment.

## Legacy migration records

Older phase plans under `doc/slices/` describe desired work and preserve design rationale. Their completion labels are not reliable source-of-truth indicators; compare each item with the current source, tests, and wiring matrix before treating it as implemented. The current structure does not imply full Feature-Sliced Architecture conformance or production readiness.
